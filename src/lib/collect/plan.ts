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

/**
 * '다음 페이지 있음'이라 해놓고 빈 페이지가 오면 다시 요청할 횟수.
 * 실측(2026-12): 빠른 연속 요청 뒤 쿠팡이 정상 구조의 빈 페이지를 돌려줬다 — 그대로 믿으면
 * 그 해가 끝난 것으로 오판해 이전 주문을 조용히 빠뜨린다.
 */
export const MAX_EMPTY_RETRIES = 2;
/** 이만큼 페이지를 받을 때마다 한 번 길게 쉰다(차단 예방). */
export const REST_EVERY_PAGES = 25;
/** 이보다 오래된 주문은 상태가 바뀔 일이 거의 없어 '이미 받았으면 다시 볼 필요 없음'으로 본다. */
export const SETTLED_AFTER_DAYS = 30;

/** 페이지의 모든 주문이 충분히 오래됐는지 (최근 주문은 배송 상태·취소가 바뀔 수 있어 항상 다시 받는다). */
export function isOldEnough(orderedAtList: string[], now: number = Date.now()): boolean {
  if (orderedAtList.length === 0) return false;
  const cutoff = now - SETTLED_AFTER_DAYS * 24 * 60 * 60 * 1000;
  return orderedAtList.every((d) => {
    const t = Date.parse(d);
    return Number.isFinite(t) && t < cutoff;
  });
}

/** 커서 a가 b보다 더 과거(더 깊은) 위치인지 — 이어 받기 점프가 뒤로 가지 않게. */
export function isDeeper(a: { year: number; pageIndex: number }, b: { year: number; pageIndex: number }): boolean {
  return a.year < b.year || (a.year === b.year && a.pageIndex > b.pageIndex);
}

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
