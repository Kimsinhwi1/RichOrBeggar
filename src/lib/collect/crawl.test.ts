import { describe, it, expect } from 'vitest';
import { crawlOrders, BlockedError, type CrawlDeps, type CrawlHooks } from './crawl';
import { buildListUrl, shouldContinueToPreviousYear, isOldEnough, isDeeper, FLOOR_YEAR, MAX_EMPTY_RETRIES } from './plan';
import type { ExtractConfig } from '../selectors/schema';
import type { OrderItem } from '../types';
import rawConfig from '../../../public/selectors.json';
import { wrapNextData } from '../parser/fixtures/synthetic';

const CONFIG = rawConfig as ExtractConfig;

/**
 * 가짜 쿠팡: years[연도] = 페이지별 주문 수. 페이지당 주문마다 상품 1개.
 * flaky['연도:페이지'] = 실제 데이터 대신 빈 페이지를 돌려줄 횟수(실측된 차단 현상 재현).
 */
function fakeCoupang(years: Record<number, number[]>, flaky: Record<string, number> = {}) {
  const requested: string[] = [];
  const left = { ...flaky };
  const fetchPage = async (url: string) => {
    requested.push(url);
    const q = new URLSearchParams(url.split('?')[1]);
    const year = Number(q.get('requestYear'));
    const page = Number(q.get('pageIndex'));
    const pages = years[year] ?? [];
    const key = `${year}:${page}`;
    const throttled = (left[key] ?? 0) > 0;
    if (throttled) left[key] -= 1;
    const count = throttled ? 0 : (pages[page] ?? 0);
    const orderList = Array.from({ length: count }, (_, i) => ({
      orderId: Number(`${year}${String(page).padStart(2, '0')}${i}`),
      orderedAt: Date.UTC(year, 5, 1),
      allCanceled: false,
      deliveryGroupList: [{ groupStatus: { status: 'FINAL_DELIVERY' }, productList: [{ productId: i + 1, productName: `상품${i}`, quantity: 1, unitPrice: 1000, discountedUnitPrice: 1000, allCanceled: false }] }],
    }));
    // 차단 시에도 '정상 구조의 빈 페이지 + hasNext:false'를 돌려준다(실측과 동일)
    const hasNext = !throttled && page < pages.length - 1;
    return wrapNextData({ props: { pageProps: { domains: { desktopOrder: { orderList, orderPagination: { hasNext, nextPageIndex: hasNext ? page + 1 : 0 } } } } } });
  };
  return { fetchPage, requested };
}

const noWait = async () => {};

interface RunOpts {
  stopAfter?: number;
  stored?: Set<string>; // 이전 수집으로 이미 저장된 orderId (settled 판정용)
  deps?: Partial<CrawlDeps>;
  flaky?: Record<string, number>;
}

async function run(years: Record<number, number[]>, startYear: number, opts: RunOpts = {}) {
  const fake = fakeCoupang(years, opts.flaky);
  const saved: OrderItem[] = [];
  const backoffs: number[] = [];
  let pages = 0;
  const hooks: CrawlHooks = {
    onPage: async (items) => { saved.push(...items); pages += 1; },
    shouldStop: () => opts.stopAfter != null && pages >= opts.stopAfter,
    isSettledPage: opts.stored ? async (items) => items.every((i) => opts.stored!.has(i.orderId)) : undefined,
  };
  const outcome = await crawlOrders(CONFIG, hooks, {
    fetchPage: fake.fetchPage,
    wait: noWait,
    backoff: async (a) => { backoffs.push(a); },
    startYear,
    ...opts.deps,
  });
  return { outcome, saved, requested: fake.requested, backoffs };
}

/** years 데이터에서 주어진 연도·페이지들의 orderId 집합 (이미 저장됨을 흉내) */
function idsOf(years: Record<number, number[]>, picks: Array<[number, number]>): Set<string> {
  const s = new Set<string>();
  for (const [y, p] of picks) for (let i = 0; i < (years[y]?.[p] ?? 0); i += 1) s.add(`${y}${String(p).padStart(2, '0')}${i}`);
  return s;
}

describe('plan 함수', () => {
  it('buildListUrl: 설정 파라미터, 구버전 설정은 기본값', () => {
    expect(buildListUrl(CONFIG, 2026, 3)).toBe('/ssr/desktop/order/list?requestYear=2026&pageIndex=3');
    const legacy = { ...CONFIG, pagination: { hasNext: 'x', nextPageIndex: 'y' } } as ExtractConfig;
    expect(buildListUrl(legacy, 2025, 0)).toBe('/ssr/desktop/order/list?requestYear=2025&pageIndex=0');
  });
  it('shouldContinueToPreviousYear: 빈 해 2연속·하한 연도에서 멈춤', () => {
    expect(shouldContinueToPreviousYear(2020, 1)).toBe(true);
    expect(shouldContinueToPreviousYear(2020, 2)).toBe(false);
    expect(shouldContinueToPreviousYear(FLOOR_YEAR, 0)).toBe(false);
  });
  it('isOldEnough: 30일 이내 주문이 섞이면 false', () => {
    const now = Date.UTC(2026, 11, 8);
    expect(isOldEnough(['2026-10-01', '2026-09-01'], now)).toBe(true);
    expect(isOldEnough(['2026-12-01', '2026-09-01'], now)).toBe(false);
    expect(isOldEnough([], now)).toBe(false);
  });
  it('isDeeper: 더 과거 위치 판정', () => {
    expect(isDeeper({ year: 2024, pageIndex: 0 }, { year: 2025, pageIndex: 9 })).toBe(true);
    expect(isDeeper({ year: 2025, pageIndex: 5 }, { year: 2025, pageIndex: 2 })).toBe(true);
    expect(isDeeper({ year: 2026, pageIndex: 1 }, { year: 2025, pageIndex: 0 })).toBe(false);
  });
});

describe('연도별 전체 수집 (6개월 범위 밖 주문)', () => {
  it('올해 1~6월과 지난 해들까지 모두 수집, 빈 해 2연속 후 종료', async () => {
    const { outcome, saved, requested } = await run({ 2026: [5, 5, 2], 2025: [5, 3], 2024: [4] }, 2026);
    expect(saved).toHaveLength(24);
    expect(outcome).toMatchObject({ kind: 'done', incremental: false, oldestYearWithOrders: 2024 });
    expect(requested.every((u) => u.includes('requestYear='))).toBe(true);
    expect(requested.some((u) => u.includes('requestYear=2021'))).toBe(false);
  });

  it('사이에 빈 해가 1년 끼어 있어도 계속 찾는다', async () => {
    const { saved, outcome } = await run({ 2026: [2], 2024: [3] }, 2026);
    expect(saved).toHaveLength(5);
    expect(outcome).toMatchObject({ oldestYearWithOrders: 2024 });
  });

  it('구조가 바뀌어 읽을 수 없으면 broken', async () => {
    const outcome = await crawlOrders(
      CONFIG,
      { onPage: async () => {}, shouldStop: () => false },
      { fetchPage: async () => '<html><body>로그인이 필요합니다</body></html>', wait: noWait, backoff: noWait, startYear: 2026 },
    );
    expect(outcome.kind).toBe('broken');
  });
});

describe('차단 의심 빈 페이지 (2026-12 실측 재현)', () => {
  it("'있다던' 페이지가 잠깐 비어 오면 쉬었다 재시도해서 이어 받는다", async () => {
    const years = { 2025: [5, 5, 5], 2024: [5] };
    const { saved, outcome, backoffs } = await run(years, 2025, { flaky: { '2025:1': 1 } });
    expect(saved).toHaveLength(20); // 빠짐없이
    expect(outcome.kind).toBe('done');
    expect(backoffs).toContain(1);
  });

  it('재시도해도 계속 비면 조용히 넘어가지 않고 throttled + 이어 받을 지점', async () => {
    const years = { 2025: [5, 5, 5] };
    const { outcome, saved } = await run(years, 2025, { flaky: { '2025:1': MAX_EMPTY_RETRIES + 5 } });
    expect(outcome).toMatchObject({ kind: 'throttled', resumeFrom: { year: 2025, pageIndex: 1 } });
    expect(saved).toHaveLength(5);
  });

  it('지난번 차단 의심 지점이 다시 비면 진짜 끝으로 받아들인다(무한 반복 방지)', async () => {
    // hasNext=true였는데 실제로 다음 페이지가 없는 경우를 흉내: 2025 p1이 계속 빔
    const years = { 2025: [5, 0], 2024: [3] };
    const { outcome, saved } = await run(years, 2025, { deps: { acceptEmptyAt: { year: 2025, pageIndex: 1 } } });
    expect(outcome.kind).toBe('done');
    expect(saved).toHaveLength(8); // 2025 p0 + 2024
  });

  it('해의 첫 페이지가 비면 한 번 더 확인한다 — 잠깐 막힌 거면 그 해를 놓치지 않는다', async () => {
    const years = { 2026: [2], 2025: [5, 1] };
    const { saved } = await run(years, 2026, { flaky: { '2025:0': 1 } });
    expect(saved).toHaveLength(8);
  });

  it('25페이지마다 한 번 길게 쉰다', async () => {
    const { backoffs } = await run({ 2026: Array(30).fill(5) }, 2026);
    expect(backoffs.length).toBeGreaterThanOrEqual(1);
  });
});

describe('중지 후 이어 받기 / 빠른 업데이트', () => {
  const years = { 2026: [5, 5, 5, 5], 2025: [5, 5], 2024: [3] };

  it('중지하면 이어 받을 지점을 알려준다', async () => {
    const { outcome } = await run(years, 2026, { stopAfter: 2 });
    expect(outcome).toMatchObject({ kind: 'stopped', resumeFrom: { year: 2026, pageIndex: 2 } });
  });

  it('최대 페이지에 도달하면 capped + 이어 받을 지점', async () => {
    const { outcome } = await run(years, 2026, { deps: { maxPages: 3 } });
    expect(outcome).toMatchObject({ kind: 'capped', pagesDone: 3, resumeFrom: { year: 2026, pageIndex: 3 } });
  });

  it('이어 받기: 맨 위 새 주문을 먼저 받고, 이미 받은 구간에 닿으면 멈춘 지점으로 건너뛴다', async () => {
    // 지난번: 2026 p0~p3 저장 후 2025 p0에서 멈춤. 그 사이 새 주문 페이지(=p0)는 없다고 가정.
    const stored = idsOf(years, [[2026, 0], [2026, 1], [2026, 2], [2026, 3]]);
    const { outcome, requested } = await run(years, 2026, { stored, deps: { resumeFrom: { year: 2025, pageIndex: 0 } } });
    expect(outcome).toMatchObject({ kind: 'done', incremental: false, oldestYearWithOrders: 2024 });
    // p0이 이미 받은 페이지 → 바로 2025 p0으로 점프 (2026 p1~p3는 다시 받지 않음)
    expect(requested.filter((u) => u.includes('requestYear=2026'))).toHaveLength(1);
    expect(requested.some((u) => u.includes('requestYear=2025&pageIndex=0'))).toBe(true);
  });

  it('끝까지 받은 적 있으면, 새 주문만 받고 이미 받은 페이지에서 끝낸다', async () => {
    // 2026 p1 이후는 모두 저장돼 있음. p0만 새 주문.
    const stored = idsOf(years, [[2026, 1], [2026, 2], [2026, 3], [2025, 0], [2025, 1], [2024, 0]]);
    const { outcome, requested, saved } = await run(years, 2026, { stored, deps: { historyComplete: true } });
    expect(outcome).toMatchObject({ kind: 'done', incremental: true });
    expect(requested).toHaveLength(2); // p0(새 주문) + p1(이미 받음 → 종료)
    expect(saved).toHaveLength(10);
  });

  it('이어 받을 지점이 지금 위치보다 앞(덜 과거)이면 뒤로 점프하지 않는다', async () => {
    const stored = idsOf(years, [[2026, 2], [2026, 3]]);
    const { requested } = await run(years, 2026, { stored, deps: { resumeFrom: { year: 2026, pageIndex: 1 } } });
    const p1Hits = requested.filter((u) => u.endsWith('requestYear=2026&pageIndex=1')).length;
    expect(p1Hits).toBe(1); // 다시 돌아가 p1을 또 받지 않음
  });
});

describe('HTTP 403 거부 (2026-12 사용자 제보 재현)', () => {
  /** 처음 n번은 403으로 거부하고 그다음부터 정상 응답하는 fetchPage */
  function rejectFirst(years: Record<number, number[]>, n: number, at?: string) {
    const fake = fakeCoupang(years);
    let left = n;
    return async (url: string) => {
      const hit = at == null || url.endsWith(at);
      if (hit && left > 0) { left -= 1; throw new BlockedError(403); }
      return fake.fetchPage(url);
    };
  }

  it('잠깐 거부되면 오래 쉬었다 재시도해서 이어 받는다', async () => {
    const years = { 2026: [5, 5], 2025: [5] };
    const { outcome, saved, backoffs } = await run(years, 2026, {
      deps: { fetchPage: rejectFirst(years, 1, 'requestYear=2026&pageIndex=1') },
    });
    expect(outcome.kind).toBe('done');
    expect(saved).toHaveLength(15);
    expect(backoffs[0]).toBeGreaterThan(1); // 빈 페이지보다 길게
  });

  it('첫 요청부터 계속 거부되면 오류 대신 throttled + 그 지점부터 이어 받기', async () => {
    const years = { 2026: [5] };
    const { outcome, saved } = await run(years, 2026, { deps: { fetchPage: rejectFirst(years, 99) } });
    expect(outcome).toMatchObject({ kind: 'throttled', resumeFrom: { year: 2026, pageIndex: 0 } });
    expect(saved).toHaveLength(0);
  });

  it('중간에 계속 거부되면 받은 건 남기고 그 페이지부터 이어 받는다', async () => {
    const years = { 2026: [5, 5, 5] };
    const { outcome, saved } = await run(years, 2026, {
      deps: { fetchPage: rejectFirst(years, 99, 'requestYear=2026&pageIndex=2') },
    });
    expect(outcome).toMatchObject({ kind: 'throttled', resumeFrom: { year: 2026, pageIndex: 2 } });
    expect(saved).toHaveLength(10);
  });

  it('거부가 아닌 오류는 그대로 던진다', async () => {
    const years = { 2026: [5] };
    const fetchPage = async () => { throw new Error('boom'); };
    await expect(run(years, 2026, { deps: { fetchPage } })).rejects.toThrow('boom');
  });
});
