import type { OrderItem } from '../types';
import type { ExtractConfig } from '../selectors/schema';
import { parseOrders, type ParseResult } from '../parser/parseOrders';
import {
  buildListUrl, shouldContinueToPreviousYear, isDeeper,
  MAX_PAGES, MAX_EMPTY_RETRIES, REST_EVERY_PAGES,
} from './plan';

// 연도별 전체 주문 순회. 네트워크·대기를 주입받아 테스트 가능하게 한다.
// 화면을 이동하지 않고 각 페이지 HTML을 받아 __NEXT_DATA__를 파싱한다.
//
// 항상 올해 첫 페이지부터 시작한다(새 주문을 놓치지 않기 위해). 그러다
// '이미 받았고 충분히 오래된' 페이지에 닿으면:
//  - 지난번에 멈춘 지점(resumeFrom)이 있으면 그리로 건너뛰고,
//  - 이전에 끝까지 받은 적이 있으면(historyComplete) 거기서 끝낸다(빠른 업데이트).

export interface CrawlCursor {
  year: number;
  pageIndex: number;
}

export interface CrawlProgress extends CrawlCursor {
  pagesDone: number;
  itemsFound: number;
  /** 전체 페이지 수를 아는 출처만 (네이버페이) */
  totalPages?: number;
}

export interface CrawlHooks {
  /** 페이지마다 호출 — 여기서 저장한다. */
  onPage: (items: OrderItem[], progress: CrawlProgress) => Promise<void>;
  /** true면 다음 요청 전에 멈춘다(중지 버튼). */
  shouldStop: () => boolean;
  /** 이 페이지의 주문이 전부 이전에 저장됐고 충분히 오래됐는지 (저장 전에 호출). */
  isSettledPage?: (items: OrderItem[]) => Promise<boolean>;
}

export interface CrawlDeps {
  fetchPage: (url: string) => Promise<string>;
  /** 페이지 사이 기본 대기 */
  wait: () => Promise<void>;
  /** 빈 페이지 재시도·정기 휴식용 긴 대기 (attempt: 1, 2, …) */
  backoff: (attempt: number) => Promise<void>;
  startYear: number;
  /** 지난번에 멈춘 지점 — 따라잡으면 이리로 건너뛴다 */
  resumeFrom?: CrawlCursor;
  /** 이전에 끝까지 수집한 적 있음 — 따라잡으면 끝낸다 */
  historyComplete?: boolean;
  /** 지난번 차단 의심 지점. 여기가 다시 비면 진짜 끝으로 받아들인다(무한 반복 방지) */
  acceptEmptyAt?: CrawlCursor;
  maxPages?: number;
  // ── 출처별 차이 (기본값 = 쿠팡) ──
  /** 커서 → 목록 URL (기본: 쿠팡 연도·페이지 URL) */
  buildUrl?: (cur: CrawlCursor) => string;
  /** HTML → 파싱 결과 (기본: 쿠팡 파서) */
  parse?: (html: string) => ParseResult;
  /** 첫 페이지 번호 (쿠팡 0, 네이버페이 1) */
  firstPageIndex?: number;
  /** 연도 구분 없이 한 줄로 이어지는 목록 (네이버페이) — 끝나면 이전 연도로 가지 않는다 */
  singleSegment?: boolean;
}

interface Totals {
  pagesDone: number;
  itemsFound: number;
  oldestYearWithOrders: number | null;
}

export type CrawlOutcome =
  | (Totals & { kind: 'done'; incremental: boolean })
  | (Totals & { kind: 'stopped' | 'capped' | 'throttled'; resumeFrom: CrawlCursor })
  | { kind: 'broken'; message: string; pagesDone: number; itemsFound: number };

/**
 * 사이트가 요청을 거부함(HTTP 403/429/503 — 짧은 시간에 많이 요청했을 때).
 * fetchPage가 던지면 쉬었다 다시 시도하고, 계속 막히면 'throttled'로 멈춰 이어 받을 지점을 남긴다.
 */
export class BlockedError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`요청이 거부됨 (HTTP ${status})`);
    this.name = 'BlockedError';
    this.status = status;
  }
}

/** 거부(403 등)된 요청을 다시 시도할 횟수 — 빈 페이지보다 오래 쉰다(30초, 60초). */
const MAX_BLOCKED_RETRIES = 2;
const BLOCKED_BACKOFF_SCALE = 3;

const same = (a?: CrawlCursor, b?: CrawlCursor) => !!a && !!b && a.year === b.year && a.pageIndex === b.pageIndex;

/**
 * 페이지를 받아 파싱한다. 빈 페이지가 오면 쉬었다 다시 확인한다:
 * 해의 첫 페이지는 1번(진짜 빈 해일 수 있음), '있다던' 이어지는 페이지는 여러 번.
 * 끝까지 비면 첫 페이지는 빈 해로, 이어지는 페이지는 차단 의심('throttled')으로 본다.
 */
async function fetchChecked(cfg: ExtractConfig, deps: CrawlDeps, cur: CrawlCursor): Promise<ParseResult | 'throttled'> {
  const first = cur.pageIndex === (deps.firstPageIndex ?? 0);
  const limit = first ? 1 : MAX_EMPTY_RETRIES;
  const url = deps.buildUrl ? deps.buildUrl(cur) : buildListUrl(cfg, cur.year, cur.pageIndex);
  const parse = deps.parse ?? ((html: string) => parseOrders(html, cfg));
  let empty = 0;
  let blocked = 0;
  for (;;) {
    let html: string;
    try {
      html = await deps.fetchPage(url);
    } catch (err) {
      if (!(err instanceof BlockedError)) throw err;
      // 거부는 '빈 해'일 수 없으므로 첫 페이지여도 진짜 끝으로 받아들이지 않는다.
      if (blocked >= MAX_BLOCKED_RETRIES) return 'throttled';
      blocked += 1;
      await deps.backoff(blocked * BLOCKED_BACKOFF_SCALE);
      continue;
    }
    const result = parse(html);
    if (result.aborted || result.orderCount > 0) return result;
    if (empty >= limit) return first || same(cur, deps.acceptEmptyAt) ? result : 'throttled';
    empty += 1;
    await deps.backoff(empty);
  }
}

/** 받은 항목 중 가장 오래된 주문 연도 (출처와 무관하게 날짜로 계산). */
function oldestYear(items: OrderItem[], prev: number | null): number | null {
  let y = prev;
  for (const i of items) {
    const v = Number(i.orderedAt.slice(0, 4));
    if (Number.isFinite(v) && v > 0 && (y == null || v < y)) y = v;
  }
  return y;
}

export async function crawlOrders(cfg: ExtractConfig, hooks: CrawlHooks, deps: CrawlDeps): Promise<CrawlOutcome> {
  const maxPages = deps.maxPages ?? MAX_PAGES;
  const t: Totals = { pagesDone: 0, itemsFound: 0, oldestYearWithOrders: null };
  const firstPage = deps.firstPageIndex ?? 0;
  let cur: CrawlCursor = { year: deps.startYear, pageIndex: firstPage };
  let pendingJump = deps.resumeFrom;
  let yearOrders = 0;
  let emptyYearStreak = 0;

  for (;;) {
    if (hooks.shouldStop()) return { ...t, kind: 'stopped', resumeFrom: cur };
    if (t.pagesDone >= maxPages) return { ...t, kind: 'capped', resumeFrom: cur };

    const result = await fetchChecked(cfg, deps, cur);
    if (result === 'throttled') return { ...t, kind: 'throttled', resumeFrom: cur };
    if (result.aborted) {
      return { kind: 'broken', message: result.errors[0]?.message ?? '주문 내역을 읽지 못했습니다.', pagesDone: t.pagesDone, itemsFound: t.itemsFound };
    }

    const settled = result.items.length > 0 && hooks.isSettledPage ? await hooks.isSettledPage(result.items) : false;
    t.pagesDone += 1;
    t.itemsFound += result.items.length;
    yearOrders += result.orderCount;
    t.oldestYearWithOrders = oldestYear(result.items, t.oldestYearWithOrders);
    await hooks.onPage(result.items, { ...cur, pagesDone: t.pagesDone, itemsFound: t.itemsFound, totalPages: result.totalPages });

    if (settled) {
      // 이미 받은 구간에 닿음 → 멈췄던 지점으로 건너뛰거나(더 과거일 때만), 끝까지 받은 적 있으면 종료.
      const jump = pendingJump;
      pendingJump = undefined;
      if (jump && isDeeper(jump, cur)) {
        cur = { ...jump };
        yearOrders = cur.pageIndex > firstPage ? 1 : 0; // 이어 받는 해는 앞쪽에 주문이 있었다
        await deps.wait();
        continue;
      }
      if (deps.historyComplete) return { ...t, kind: 'done', incremental: true };
    }

    if (t.pagesDone % REST_EVERY_PAGES === 0) await deps.backoff(1);

    const next = result.pageInfo.nextPageIndex;
    // next <= pageIndex: 페이지 정보가 이상하면 무한 반복하지 않도록 그 해를 끝낸다.
    if (result.pageInfo.hasNext && next != null && next > cur.pageIndex) {
      cur = { year: cur.year, pageIndex: next };
      await deps.wait();
      continue;
    }

    if (deps.singleSegment) return { ...t, kind: 'done', incremental: false };
    emptyYearStreak = yearOrders === 0 ? emptyYearStreak + 1 : 0;
    if (!shouldContinueToPreviousYear(cur.year, emptyYearStreak)) return { ...t, kind: 'done', incremental: false };
    cur = { year: cur.year - 1, pageIndex: firstPage };
    yearOrders = 0;
    await deps.wait();
  }
}
