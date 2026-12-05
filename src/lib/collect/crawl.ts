import type { OrderItem } from '../types';
import type { ExtractConfig } from '../selectors/schema';
import { parseOrders } from '../parser/parseOrders';
import { buildListUrl, shouldContinueToPreviousYear, MAX_PAGES } from './plan';

// 연도별 전체 주문 순회. 네트워크(fetchPage)와 대기(wait)를 주입받아 테스트 가능하게 한다.
// 화면을 이동하지 않고 각 페이지 HTML을 받아 __NEXT_DATA__를 파싱하므로,
// 사용자가 쿠팡 화면에서 어느 페이지를 보고 있든 결과가 같다.

export interface CrawlProgress {
  year: number;
  pageIndex: number;
  pagesDone: number;
  itemsFound: number;
}

export interface CrawlHooks {
  /** 페이지마다 호출 — 여기서 저장한다. */
  onPage: (items: OrderItem[], progress: CrawlProgress) => Promise<void>;
  /** true면 다음 요청 전에 멈춘다(중지 버튼). */
  shouldStop: () => boolean;
}

export interface CrawlCursor {
  year: number;
  pageIndex: number;
}

export interface CrawlDeps {
  fetchPage: (url: string) => Promise<string>;
  wait: () => Promise<void>;
  startYear: number;
  /** 지난번 상한에 걸린 지점부터 이어 받을 때(첫 연도에만 적용). */
  startPageIndex?: number;
  maxPages?: number;
}

export type CrawlOutcome =
  | { kind: 'done' | 'stopped'; pagesDone: number; itemsFound: number; oldestYearWithOrders: number | null }
  | { kind: 'capped'; pagesDone: number; itemsFound: number; oldestYearWithOrders: number | null; resumeFrom: CrawlCursor }
  | { kind: 'broken'; message: string; pagesDone: number; itemsFound: number };

export async function crawlOrders(cfg: ExtractConfig, hooks: CrawlHooks, deps: CrawlDeps): Promise<CrawlOutcome> {
  const maxPages = deps.maxPages ?? MAX_PAGES;
  let pagesDone = 0;
  let itemsFound = 0;
  let emptyYearStreak = 0;
  let oldestYearWithOrders: number | null = null;
  const end = (kind: 'done' | 'stopped'): CrawlOutcome => ({ kind, pagesDone, itemsFound, oldestYearWithOrders });

  for (let year = deps.startYear; ; year -= 1) {
    let pageIndex = year === deps.startYear ? (deps.startPageIndex ?? 0) : 0;
    // 중간부터 이어 받는 해는 앞 페이지에 이미 주문이 있었으므로 '빈 해'로 세지 않는다.
    let yearOrders = pageIndex > 0 ? 1 : 0;

    for (;;) {
      if (hooks.shouldStop()) return end('stopped');
      if (pagesDone >= maxPages) {
        return { kind: 'capped', pagesDone, itemsFound, oldestYearWithOrders, resumeFrom: { year, pageIndex } };
      }

      const result = parseOrders(await deps.fetchPage(buildListUrl(cfg, year, pageIndex)), cfg);
      if (result.aborted) {
        const message = result.errors[0]?.message ?? '주문 내역을 읽지 못했습니다.';
        return { kind: 'broken', message, pagesDone, itemsFound };
      }
      pagesDone += 1;
      itemsFound += result.items.length;
      yearOrders += result.orderCount;
      if (result.orderCount > 0) oldestYearWithOrders = year;
      await hooks.onPage(result.items, { year, pageIndex, pagesDone, itemsFound });

      const next = result.pageInfo.nextPageIndex;
      // next <= pageIndex: 페이지 정보가 이상하면 무한 반복하지 않도록 그 해를 끝낸다.
      if (!result.pageInfo.hasNext || next == null || next <= pageIndex) break;
      pageIndex = next;
      await deps.wait();
    }

    emptyYearStreak = yearOrders === 0 ? emptyYearStreak + 1 : 0;
    if (!shouldContinueToPreviousYear(year, emptyYearStreak)) return end('done');
    await deps.wait();
  }
}
