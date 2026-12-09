// 수집 버튼 + 진행·결과·오류 안내 (쿠팡·네이버페이 공용).
// 출처별로 다른 건 수집 함수·진행 표시·상태 키뿐이다.

import { LoginRequiredError, loadCrawlState, saveCrawlState, type CrawlState } from './collect';
import { injectButton, setButtonState, showReviewPrompt, showResultToast, showErrorCard } from './ui';
import { reportMailto } from '../lib/report';
import { getActiveProfile } from '../lib/profile';
import { recordCollectionSuccess, markReviewPromptDone, REVIEW_URL } from '../lib/review';
import { MAX_PAGES } from '../lib/collect/plan';
import type { CrawlHooks, CrawlOutcome, CrawlProgress } from '../lib/collect/crawl';
import { PLATFORM_LABEL, type OrderItem, type Platform } from '../lib/types';
import type { SaveOrdersResult } from '../lib/messaging/types';

export interface CollectorOptions {
  platform: Platform;
  collect: (hooks: Omit<CrawlHooks, 'isSettledPage'>, state: CrawlState) => Promise<CrawlOutcome>;
  /** 진행 상태 저장 키 (프로필별) */
  stateKey: (profile: string) => string;
  /** 버튼에 보일 진행 상황 */
  progressLabel: (p: CrawlProgress) => string;
}

const STOP_LABEL = '■ 수집 중지';

export function runCollector(opts: CollectorOptions): void {
  const site = PLATFORM_LABEL[opts.platform];
  const label = `쿠팡 가계부: ${opts.platform === 'coupang' ? '' : `${site} `}내역 가져오기`;
  let collecting = false;
  let stopRequested = false;

  const reset = () => {
    collecting = false;
    stopRequested = false;
    setButtonState(label, 'idle');
  };

  const showFailure = (message: string, detail: string) =>
    showErrorCard(message, () => window.open(reportMailto(`[${site}] ${detail}`), '_blank'));

  const saveItems = async (items: OrderItem[]) =>
    (await chrome.runtime.sendMessage({ type: 'SAVE_ORDERS', items })) as SaveOrdersResult;

  const countOrders = async () =>
    ((await chrome.runtime.sendMessage({ type: 'COUNT_ORDERS' })) as { total: number }).total;

  /** 새로 추가된 건수를 보여줘 "숫자가 안 바뀐다"는 혼란을 막는다. */
  function report(outcome: CrawlOutcome, added: number, total: number, profile: string) {
    reset();
    if (outcome.kind === 'broken') {
      showFailure(`내역을 읽지 못했습니다. ${site} 화면이 변경됐을 수 있어요.`, outcome.message);
      return;
    }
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
      head = `${site}가 잠시 요청을 막았어요(짧은 시간에 많이 요청하면 생겨요). 받은 건 저장됐고, 5분쯤 뒤 ${again}`;
    }
    showResultToast(`${head} · 새로 ${added}건 추가 · [${profile}] 누적 ${total}건`, () =>
      void chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD' }), outcome.kind !== 'done');
  }

  async function maybeAskForReview() {
    if (!(await recordCollectionSuccess())) return;
    await markReviewPromptDone(); // 노출 시점에 표시 → 두 번 뜨지 않음
    showReviewPrompt(() => window.open(REVIEW_URL, '_blank', 'noopener'), () => {});
  }

  async function start() {
    collecting = true;
    stopRequested = false;
    setButtonState(`${STOP_LABEL} (준비 중)`, 'stop');

    const profile = await getActiveProfile();
    const before = await countOrders();
    let total = before;
    const key = opts.stateKey(profile);
    const state = await loadCrawlState(key);

    const outcome = await opts.collect(
      {
        shouldStop: () => stopRequested,
        onPage: async (items, p) => {
          // 수집 시점의 프로필로 태깅 → 계정별로 분리 보관.
          if (items.length) total = (await saveItems(items.map((i) => ({ ...i, profile })))).total;
          setButtonState(`${STOP_LABEL} (${opts.progressLabel(p)})`, 'stop');
        },
      },
      state,
    );

    await saveCrawlState(key, state, outcome);
    report(outcome, Math.max(0, total - before), total, profile);
    if (outcome.kind === 'done') await maybeAskForReview(); // DESIGN 6.1
  }

  async function onClick() {
    if (collecting) {
      // 진행 중인 요청이 끝나면 다음 요청 전에 멈춘다. 그때까지 받은 건 저장돼 있다.
      stopRequested = true;
      setButtonState('중지하는 중…', 'stop');
      return;
    }
    try {
      await start();
    } catch (err) {
      console.error(`[쿠팡 가계부] ${site} 수집 실패:`, err); // 에러 미삼킴(DESIGN 4.6)
      reset();
      const message = err instanceof LoginRequiredError
        ? `${site} 로그인이 풀린 것 같아요. 다시 로그인한 뒤 눌러주세요.`
        : '수집 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.';
      showFailure(message, err instanceof Error ? err.message : String(err));
    }
  }

  injectButton(() => void onClick());
  setButtonState(label, 'idle');
}
