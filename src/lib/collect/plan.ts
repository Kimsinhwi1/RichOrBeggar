import type { ExtractConfig } from '../selectors/schema';

// 쿠팡 기본 주문목록은 최근 ~6개월만 보여준다(2026-12 확인). 그보다 오래된 주문은
// 연도 파라미터(requestYear)로 한 해씩 요청해야만 나온다. 쿠팡은 연말 페이지에서
// 이전 연도로 자동 연결해주지 않으므로(nextYear=0) 연도 이동은 우리가 직접 한다.

export const DEFAULT_LIST_URL = '/ssr/desktop/order/list';
export const DEFAULT_PAGE_PARAM = 'pageIndex';
export const DEFAULT_YEAR_PARAM = 'requestYear';

/** 이보다 이전 연도는 요청하지 않는다(쿠팡 로켓배송 이전). */
export const FLOOR_YEAR = 2010;
/** 주문이 없는 해가 이만큼 연속되면 그 이전에도 주문이 없다고 보고 멈춘다. */
export const EMPTY_YEAR_STREAK_TO_STOP = 2;
/**
 * 한 번의 수집에서 요청할 최대 페이지 수(페이지당 주문 5건 → 최대 1,500건).
 * 화면 이동 대신 HTML만 받아오므로 페이지당 부담은 전체 페이지 로드보다 훨씬 작다.
 * 사용자는 언제든 중지할 수 있다.
 */
export const MAX_PAGES = 300;

/** 연도·페이지에 해당하는 주문목록 URL (같은 출처 상대경로). 설정이 없으면 기본값. */
export function buildListUrl(cfg: ExtractConfig, year: number, pageIndex: number): string {
  const p = cfg.pagination;
  const params = new URLSearchParams();
  params.set(p.yearParam ?? DEFAULT_YEAR_PARAM, String(year));
  params.set(p.pageParam ?? DEFAULT_PAGE_PARAM, String(pageIndex));
  return `${p.listUrl ?? DEFAULT_LIST_URL}?${params.toString()}`;
}

/** 지금 연도를 끝냈을 때, 한 해 더 거슬러 올라갈지. */
export function shouldContinueToPreviousYear(year: number, emptyYearStreak: number): boolean {
  return year - 1 >= FLOOR_YEAR && emptyYearStreak < EMPTY_YEAR_STREAK_TO_STOP;
}
