import { describe, it, expect } from 'vitest';
import { crawlOrders } from './crawl';
import { buildListUrl, shouldContinueToPreviousYear, FLOOR_YEAR } from './plan';
import type { ExtractConfig } from '../selectors/schema';
import type { OrderItem } from '../types';
import rawConfig from '../../../public/selectors.json';
import { wrapNextData } from '../parser/fixtures/synthetic';

const CONFIG = rawConfig as ExtractConfig;

/** 가짜 쿠팡: years[연도] = 페이지별 주문 수 배열. 페이지당 상품 1개씩. */
function fakeCoupang(years: Record<number, number[]>) {
  const requested: string[] = [];
  const fetchPage = async (url: string) => {
    requested.push(url);
    const q = new URLSearchParams(url.split('?')[1]);
    const year = Number(q.get('requestYear'));
    const page = Number(q.get('pageIndex'));
    const pages = years[year] ?? [];
    const count = pages[page] ?? 0;
    const orderList = Array.from({ length: count }, (_, i) => ({
      orderId: Number(`${year}${page}${i}`),
      orderedAt: Date.UTC(year, 5, 1),
      allCanceled: false,
      deliveryGroupList: [{ groupStatus: { status: 'FINAL_DELIVERY' }, productList: [{ productId: i + 1, productName: `상품${i}`, quantity: 1, unitPrice: 1000, discountedUnitPrice: 1000, allCanceled: false }] }],
    }));
    const hasNext = page < pages.length - 1;
    return wrapNextData({ props: { pageProps: { domains: { desktopOrder: { orderList, orderPagination: { hasNext, nextPageIndex: hasNext ? page + 1 : 0 } } } } } });
  };
  return { fetchPage, requested };
}

const noWait = async () => {};

async function run(years: Record<number, number[]>, startYear: number, opts: { stopAfter?: number; maxPages?: number } = {}) {
  const fake = fakeCoupang(years);
  const saved: OrderItem[] = [];
  let pages = 0;
  const outcome = await crawlOrders(
    CONFIG,
    {
      onPage: async (items) => { saved.push(...items); pages += 1; },
      shouldStop: () => opts.stopAfter != null && pages >= opts.stopAfter,
    },
    { fetchPage: fake.fetchPage, wait: noWait, startYear, maxPages: opts.maxPages },
  );
  return { outcome, saved, requested: fake.requested };
}

describe('buildListUrl', () => {
  it('설정의 연도/페이지 파라미터로 URL을 만든다', () => {
    expect(buildListUrl(CONFIG, 2026, 3)).toBe('/ssr/desktop/order/list?requestYear=2026&pageIndex=3');
  });

  it('구버전 원격 설정(필드 없음)이어도 기본값으로 동작', () => {
    const legacy = { ...CONFIG, pagination: { hasNext: 'x', nextPageIndex: 'y' } } as ExtractConfig;
    expect(buildListUrl(legacy, 2025, 0)).toBe('/ssr/desktop/order/list?requestYear=2025&pageIndex=0');
  });
});

describe('shouldContinueToPreviousYear', () => {
  it('빈 해가 2번 연속이면 멈춘다', () => {
    expect(shouldContinueToPreviousYear(2020, 1)).toBe(true);
    expect(shouldContinueToPreviousYear(2020, 2)).toBe(false);
  });
  it(`${FLOOR_YEAR}년 이전은 요청하지 않는다`, () => {
    expect(shouldContinueToPreviousYear(FLOOR_YEAR, 0)).toBe(false);
  });
});

describe('crawlOrders — 연도별 전체 수집 (2026-12 제보 버그)', () => {
  it('올해 1~6월(기본 6개월 범위 밖)과 지난 해들까지 모두 수집한다', async () => {
    // 2026: 3페이지, 2025: 2페이지, 2024: 1페이지, 2023·2022: 없음
    const { outcome, saved, requested } = await run({ 2026: [5, 5, 2], 2025: [5, 3], 2024: [4] }, 2026);
    expect(saved).toHaveLength(5 + 5 + 2 + 5 + 3 + 4);
    expect(outcome).toMatchObject({ kind: 'done', oldestYearWithOrders: 2024 });
    // 모든 요청이 연도 파라미터를 포함 — 기본(6개월) 목록에 의존하지 않는다
    expect(requested.every((u) => u.includes('requestYear='))).toBe(true);
    // 빈 해 2개(2023, 2022) 확인 후 멈춤 → 2021은 요청하지 않음
    expect(requested.some((u) => u.includes('requestYear=2021'))).toBe(false);
  });

  it('주문 없는 해가 사이에 1년 끼어 있어도 그 이전 해를 계속 찾는다', async () => {
    const { saved, outcome } = await run({ 2026: [2], 2024: [3] }, 2026); // 2025 비어 있음
    expect(saved).toHaveLength(5);
    expect(outcome).toMatchObject({ oldestYearWithOrders: 2024 });
  });

  it('빈 페이지(그 해 주문 0건)를 오류로 보지 않는다', async () => {
    const { outcome } = await run({}, 2026);
    expect(outcome.kind).toBe('done');
  });

  it('중지 요청 시 다음 요청 전에 멈춘다', async () => {
    const { outcome, saved } = await run({ 2026: [5, 5, 5, 5] }, 2026, { stopAfter: 2 });
    expect(outcome.kind).toBe('stopped');
    expect(saved).toHaveLength(10);
  });

  it('최대 페이지에 도달하면 capped + 이어 받을 지점을 알려준다', async () => {
    const { outcome } = await run({ 2026: [5, 5, 5, 5, 5] }, 2026, { maxPages: 3 });
    expect(outcome).toMatchObject({ kind: 'capped', pagesDone: 3, resumeFrom: { year: 2026, pageIndex: 3 } });
  });

  it('이어 받기: 멈춘 지점부터 시작해 나머지 + 이전 연도까지 가져온다', async () => {
    const years = { 2026: [5, 5, 5, 5, 5], 2025: [2] };
    const fake = fakeCoupang(years);
    const saved: OrderItem[] = [];
    const outcome = await crawlOrders(
      CONFIG,
      { onPage: async (items) => { saved.push(...items); }, shouldStop: () => false },
      { fetchPage: fake.fetchPage, wait: noWait, startYear: 2026, startPageIndex: 3 },
    );
    expect(saved).toHaveLength(5 + 5 + 2); // 2026 p3·p4 + 2025
    expect(fake.requested[0]).toContain('requestYear=2026&pageIndex=3');
    expect(outcome).toMatchObject({ kind: 'done', oldestYearWithOrders: 2025 });
  });

  it('구조가 바뀌어 읽을 수 없으면 broken (시나리오 C)', async () => {
    const outcome = await crawlOrders(
      CONFIG,
      { onPage: async () => {}, shouldStop: () => false },
      { fetchPage: async () => '<html><body>로그인이 필요합니다</body></html>', wait: noWait, startYear: 2026 },
    );
    expect(outcome.kind).toBe('broken');
  });
});
