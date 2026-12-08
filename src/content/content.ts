// DESIGN 4.2 / 4.4.4: content script — 수집 버튼 삽입 + 전체 주문 수집.
// 2026-12: 기본 목록이 최근 6개월만 보여줘 그 이전 주문이 수집되지 않던 버그 수정 →
// 올해부터 연도별로 거슬러 올라가며 수집(fetch). 화면은 그대로 두고 진행 상황만 표시한다.

import { collectAllYears, isOrderListPage, LoginRequiredError } from './collect';
import { injectButton, setButtonState, showReviewPrompt, showResultToast, showErrorCard } from './ui';
import { reportMailto } from '../lib/report';
import { getActiveProfile } from '../lib/profile';
import { recordCollectionSuccess, markReviewPromptDone, REVIEW_URL } from '../lib/review';
import { MAX_PAGES } from '../lib/collect/plan';
import type { CrawlOutcome, CrawlCursor } from '../lib/collect/crawl';
import type { OrderItem } from '../lib/types';
import type { SaveOrdersResult } from '../lib/messaging/types';

const LABEL = '쿠팡 가계부: 내역 가져오기';
const STOP_LABEL = '■ 수집 중지';
/** 상한에 걸려 멈춘 지점 — 다음 클릭에서 이어 받는다. */
const RESUME_KEY = 'crawlResume';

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
  const since = outcome.oldestYearWithOrders ? ` · ${outcome.oldestYearWithOrders}년부터` : '';
  const head = {
    done: '수집 완료',
    stopped: '수집을 중지했습니다',
    capped: `한 번에 최대 ${MAX_PAGES}페이지까지 수집했어요. 다시 누르면 이어서 가져옵니다`,
  }[outcome.kind];
  showResultToast(`${head} · 새로 ${added}건 추가${since} · [${profile}] 누적 ${total}건`, openDashboard);
}

async function startCollection(): Promise<void> {
  collecting = true;
  stopRequested = false;
  setButtonState(`${STOP_LABEL} (준비 중)`, 'stop');

  const profile = await getActiveProfile();
  const before = await countOrders();
  let total = before;
  const stored = await chrome.storage.local.get(RESUME_KEY);
  const resumeFrom = stored[RESUME_KEY] as CrawlCursor | undefined;

  const outcome = await collectAllYears(
    {
      shouldStop: () => stopRequested,
      onPage: async (items, p) => {
        // 수집 시점의 프로필로 태깅 → 계정별로 분리 보관.
        if (items.length) total = (await saveItems(items.map((i) => ({ ...i, profile })))).total;
        setButtonState(`${STOP_LABEL} (${p.year}년 · ${p.pagesDone}페이지 · ${p.itemsFound}건)`, 'stop');
      },
    },
    resumeFrom,
  );

  // 상한에 걸렸으면 이어 받을 지점을 남기고, 끝까지 갔거나 멈췄으면 지운다.
  if (outcome.kind === 'capped') await chrome.storage.local.set({ [RESUME_KEY]: outcome.resumeFrom });
  else if (outcome.kind !== 'broken') await chrome.storage.local.remove(RESUME_KEY);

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
