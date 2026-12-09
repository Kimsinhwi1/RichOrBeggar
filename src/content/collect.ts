import { getExtractConfig } from '../lib/selectors/loadSelectors';
import { crawlOrders, BlockedError, type CrawlHooks, type CrawlOutcome, type CrawlCursor } from '../lib/collect/crawl';
import { isOldEnough } from '../lib/collect/plan';
import { parseNaverPay } from '../lib/parser/parseNaverPay';
import { naverPayConfig, naverPayListUrl } from '../lib/naverpay/config';
import type { OrderItem } from '../lib/types';

// 수집 공용 부분(쿠팡·네이버페이). DESIGN 4.4.4: 병렬 금지, 요청 간 1.5~2.5초 랜덤 대기.
// 화면 이동 대신 같은 출처 fetch로 목록 페이지 HTML을 받아 파싱한다.

export class LoginRequiredError extends Error {
  constructor() {
    super('로그인이 필요합니다.');
  }
}

/** 프로필(계정)·출처별 수집 진행 상태 — 계정마다 받은 범위가 다르다. */
export interface CrawlState {
  /** 지난번에 멈춘 지점(중지·상한·차단) */
  resumeFrom?: CrawlCursor;
  /** 끝까지 받은 적 있음 → 이후엔 새 주문만 받고 끝낸다 */
  historyComplete?: boolean;
  /** 차단 의심으로 멈춘 지점 — 다음에 또 비면 진짜 끝으로 본다 */
  confirmEmptyAt?: CrawlCursor;
}

/** v0.2.3이 상한 도달 시 남기던 키 (쿠팡, 프로필 구분 없음) */
const LEGACY_RESUME_KEY = 'crawlResume';

export async function loadCrawlState(key: string): Promise<CrawlState> {
  const r = await chrome.storage.local.get([key, LEGACY_RESUME_KEY]);
  const state = (r[key] as CrawlState | undefined) ?? {};
  const legacy = r[LEGACY_RESUME_KEY] as CrawlCursor | undefined;
  if (legacy && key.startsWith('crawlState:') && !key.includes('naverpay') && !state.resumeFrom) state.resumeFrom = legacy;
  if (legacy) await chrome.storage.local.remove(LEGACY_RESUME_KEY);
  return state;
}

/** 결과에 따라 다음 수집이 어디서부터 이어질지 기록한다. */
export async function saveCrawlState(key: string, prev: CrawlState, outcome: CrawlOutcome): Promise<void> {
  let next: CrawlState;
  switch (outcome.kind) {
    // 끝까지 갔거나, 이미 끝까지 받은 구간에 닿아 끝남 → 이제 전체 이력이 있다
    case 'done': next = { historyComplete: true }; break;
    case 'stopped':
    case 'capped': next = { historyComplete: prev.historyComplete, resumeFrom: outcome.resumeFrom }; break;
    case 'throttled': next = { historyComplete: prev.historyComplete, resumeFrom: outcome.resumeFrom, confirmEmptyAt: outcome.resumeFrom }; break;
    default: return; // broken: 상태를 바꾸지 않는다
  }
  await chrome.storage.local.set({ [key]: next });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 예의 있는 순회를 위한 랜덤 대기(1.5~2.5초). */
function politeWait(): Promise<void> {
  return sleep(1500 + Math.floor(Math.random() * 1000));
}

/** 빈 페이지 재시도·정기 휴식: 10초, 20초, … */
function backoff(attempt: number): Promise<void> {
  return sleep(10_000 * attempt);
}

const BLOCKED_STATUSES = new Set([403, 429, 503]);

/** 목록 HTML을 받아온다(로그인 쿠키 포함). 로그인 페이지로 튕기면 알린다. */
async function fetchPage(url: string): Promise<string> {
  const res = await fetch(url, { credentials: 'include' });
  if (/login|nid\.naver\.com/i.test(res.url)) throw new LoginRequiredError();
  // 403/429/503 = 짧은 시간에 많이 요청해 사이트가 잠시 막음 → 쉬었다 재시도, 계속이면 이어 받기로 멈춤
  if (BLOCKED_STATUSES.has(res.status)) throw new BlockedError(res.status);
  if (!res.ok) throw new Error(`목록 요청 실패 (HTTP ${res.status})`);
  return res.text();
}

/** 페이지 주문이 전부 이미 저장돼 있고 충분히 오래됐는지 (최근 주문은 항상 다시 받는다). */
async function isSettledPage(items: OrderItem[]): Promise<boolean> {
  if (!isOldEnough(items.map((i) => i.orderedAt))) return false;
  const orderIds = [...new Set(items.map((i) => i.orderId))];
  const r = (await chrome.runtime.sendMessage({ type: 'KNOWN_ORDER_IDS', orderIds })) as { known: string[] };
  return r.known.length === orderIds.length;
}

type Hooks = Omit<CrawlHooks, 'isSettledPage'>;

const common = (state: CrawlState) => ({
  fetchPage,
  wait: politeWait,
  backoff,
  resumeFrom: state.resumeFrom,
  historyComplete: state.historyComplete,
  acceptEmptyAt: state.confirmEmptyAt,
});

/** 쿠팡: 올해부터 한 해씩 거슬러 올라가며 수집 (기본 목록은 최근 6개월만 보여줌). */
export async function collectCoupang(hooks: Hooks, state: CrawlState): Promise<CrawlOutcome> {
  const cfg = await getExtractConfig();
  return crawlOrders(cfg, { ...hooks, isSettledPage }, { ...common(state), startYear: new Date().getFullYear() });
}

/** 네이버페이: 결제내역 1페이지부터 마지막 페이지까지 (기간 제한 없음, 2026-12 실측). */
export async function collectNaverPay(hooks: Hooks, state: CrawlState): Promise<CrawlOutcome> {
  const cfg = await getExtractConfig();
  const np = naverPayConfig(cfg);
  return crawlOrders(cfg, { ...hooks, isSettledPage }, {
    ...common(state),
    startYear: 0,
    firstPageIndex: 1,
    singleSegment: true,
    buildUrl: (cur) => naverPayListUrl(np, cur.pageIndex),
    parse: (html) => parseNaverPay(html, cfg),
  });
}
