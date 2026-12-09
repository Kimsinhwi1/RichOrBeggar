// DESIGN 4.2 / 4.4.4: content script — 수집 버튼 삽입 + 전체 주문 수집.
// 2026-12: 기본 목록이 최근 6개월만 보여줘 그 이전 주문이 수집되지 않던 버그 수정 →
// 올해부터 연도별로 거슬러 올라가며 수집(fetch). 화면은 그대로 두고 진행 상황만 표시한다.

import { collectAllYears, isOrderListPage, LoginRequiredError, loadCrawlState, saveCrawlState } from './collect';
import { injectButton, setButtonState, showReviewPrompt, showResultToast, showErrorCard } from './ui';
import { reportMailto } from '../lib/report';
import { getActiveProfile } from '../lib/profile';
import { recordCollectionSuccess, markReviewPromptDone, REVIEW_URL } from '../lib/review';
import { MAX_PAGES } from '../lib/collect/plan';
import type { CrawlOutcome } from '../lib/collect/crawl';
import type { OrderItem } from '../lib/types';
import type { SaveOrdersResult } from '../lib/messaging/types';

const LABEL = '쿠팡 가계부: 내역 가져오기';
const STOP_LABEL = '■ 수집 중지';

let collecting = false;
let stopRequested = false;

/** content script는 chrome.tabs가 없으므로 service worker에 대시보드 열기를 요청. */
function openDashboard(): void {
  void chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD' });
}

async function saveItems(items: OrderItem[]): Promise<SaveOrdersResult> {
  return (await chrome.runtime.sendMessage({ type: 'SAVE_ORDERS', items })) as SaveOrdersResult;
}

async function countOrders(): Promise<number> {
  const r = (await chrome.runtime.sendMessage({ type: 'COUNT_ORDERS' })) as { total: number };
  return r.total;
}

function reset(): void {
  collecting = false;
  stopRequested = false;
  setButtonState(LABEL, 'idle');
}

/** 실패 안내 + "문제 알려주기"(버전·오류가 채워진 메일). */
function showFailure(message: string, detail: string): void {
  showErrorCard(message, () => window.open(reportMailto(detail), '_blank'));
}

/** 수집 결과에 맞는 안내. 새로 추가된 건수를 보여줘 "숫자가 안 바뀐다"는 혼란을 막는다. */
function report(outcome: CrawlOutcome, added: number, total: number, profile: string): void {
  reset();
  if (outcome.kind === 'broken') {
    showFailure('내역을 읽지 못했습니다. 쿠팡 화면이 변경됐을 수 있어요.', outcome.message);
    return;
  }
  const tail = ` · 새로 ${added}건 추가 · [${profile}] 누적 ${total}건`;
  const again = '다시 누르면 이어서 가져와요';
  let head: string;
  if (outcome.kind === 'done') {
    head = outcome.incremental
      ? '최신 내역까지 업데이트했어요'
      : `수집 완료${outcome.oldestYearWithOrders ? ` · ${outcome.oldestYearWithOrders}년부터` : ''}`;
  } else if (outcome.kind === 'stopped') {
    head = `수집을 중지했습니다. ${again}`;
  } else if (outcome.kind === 'capped') {
    head = `한 번에 최대 ${MAX_PAGES}페이지까지 받았어요. ${again}`;
  } else {
    head = `쿠팡이 잠시 요청을 막았어요(짧은 시간에 많이 요청하면 생겨요). 받은 건 저장됐고, 5분쯤 뒤 ${again}`;
  }
  showResultToast(head + tail, openDashboard, outcome.kind !== 'done');
}

async function startCollection(): Promise<void> {
  collecting = true;
  stopRequested = false;
  setButtonState(`${STOP_LABEL} (준비 중)`, 'stop');

  const profile = await getActiveProfile();
  const before = await countOrders();
  let total = before;
  // 계정(프로필)마다 받은 범위가 다르므로 진행 상태도 프로필별로 둔다.
  const state = await loadCrawlState(profile);

  const outcome = await collectAllYears(
    {
      shouldStop: () => stopRequested,
      onPage: async (items, p) => {
        // 수집 시점의 프로필로 태깅 → 계정별로 분리 보관.
        if (items.length) total = (await saveItems(items.map((i) => ({ ...i, profile })))).total;
        setButtonState(`${STOP_LABEL} (${p.year}년 · ${p.pagesDone}페이지 · ${p.itemsFound}건)`, 'stop');
      },
    },
    state,
  );

  await saveCrawlState(profile, state, outcome);
  report(outcome, Math.max(0, total - before), total, profile);
  if (outcome.kind === 'done') await maybeAskForReview(); // DESIGN 6.1: 성공 직후에만, 3회째 1번
}

/** 수집 성공을 기록하고, 조건이 맞으면 리뷰 요청을 1회만 띄운다. */
async function maybeAskForReview(): Promise<void> {
  if (!(await recordCollectionSuccess())) return;
  await markReviewPromptDone(); // 노출 시점에 표시 → 두 번 뜨지 않음
  showReviewPrompt(
    () => window.open(REVIEW_URL, '_blank', 'noopener'),
    () => {},
  );
}

async function onClick(): Promise<void> {
  if (collecting) {
    // 진행 중인 요청이 끝나면 다음 요청 전에 멈춘다. 그때까지 받은 건 저장돼 있다.
    stopRequested = true;
    setButtonState('중지하는 중…', 'stop');
    return;
  }
  try {
    await startCollection();
  } catch (err) {
    console.error('[쿠팡 가계부] 수집 실패:', err); // 에러 미삼킴(DESIGN 4.6)
    reset();
    const message = err instanceof LoginRequiredError
      ? '쿠팡 로그인이 풀린 것 같아요. 다시 로그인한 뒤 눌러주세요.'
      : '수집 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.';
    showFailure(message, err instanceof Error ? err.message : String(err));
  }
}

if (isOrderListPage()) {
  // 구버전(화면 이동 방식)이 남긴 진행 상태는 더 이상 쓰지 않으므로 정리한다.
  void chrome.storage.local.remove('collectSession');
  injectButton(() => void onClick());
} else {
  console.info('[쿠팡 가계부] 주문목록 페이지가 아니어서 버튼을 표시하지 않습니다:', location.href);
}
