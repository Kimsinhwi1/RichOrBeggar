import { getExtractConfig } from '../lib/selectors/loadSelectors';
import { crawlOrders, type CrawlHooks, type CrawlOutcome, type CrawlCursor } from '../lib/collect/crawl';

// DESIGN 4.4.4: 병렬 금지, 요청 간 1.5~2.5초 랜덤 대기(서버 부담 최소화).
// 2026-12: 화면 이동(location.href) 방식 → 같은 출처 fetch 방식으로 변경.
//  - 기본 목록이 최근 6개월만 보여줘서 연도별 요청이 필요해졌고,
//  - 사용자가 쿠팡 화면에서 페이지를 클릭으로 넘기면 __NEXT_DATA__가 갱신되지 않아
//    현재 문서를 읽으면 엉뚱한 페이지가 수집되는 문제도 함께 해결한다.

export class LoginRequiredError extends Error {
  constructor() {
    super('쿠팡 로그인이 필요합니다.');
  }
}

/** 주문 페이지 여부 (버튼 주입 조건). */
export function isOrderListPage(): boolean {
  return location.hostname === 'mc.coupang.com' && /order/i.test(location.pathname);
}

/** 예의 있는 순회를 위한 랜덤 대기(1.5~2.5초). */
export function politeWait(): Promise<void> {
  const ms = 1500 + Math.floor(Math.random() * 1000);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 주문목록 HTML을 받아온다(로그인 쿠키 포함). 로그인 페이지로 튕기면 알린다. */
async function fetchPage(url: string): Promise<string> {
  const res = await fetch(url, { credentials: 'include' });
  if (/login/i.test(res.url)) throw new LoginRequiredError();
  if (!res.ok) throw new Error(`주문목록 요청 실패 (HTTP ${res.status})`);
  return res.text();
}

/**
 * 올해부터 한 해씩 거슬러 올라가며 전체 주문을 수집한다.
 * resumeFrom이 있으면(지난번 상한에 걸림) 그 지점부터 이어 받는다.
 */
export async function collectAllYears(hooks: CrawlHooks, resumeFrom?: CrawlCursor): Promise<CrawlOutcome> {
  const cfg = await getExtractConfig();
  return crawlOrders(cfg, hooks, {
    fetchPage,
    wait: politeWait,
    startYear: resumeFrom?.year ?? new Date().getFullYear(),
    startPageIndex: resumeFrom?.pageIndex,
  });
}
