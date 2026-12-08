import { describe, it, expect } from 'vitest';
import { crawlOrders, type CrawlDeps } from './crawl';
import { parseNaverPay } from '../parser/parseNaverPay';
import { naverPayConfig, naverPayListUrl } from '../naverpay/config';
import { wrapNextData } from '../parser/fixtures/synthetic';
import type { ExtractConfig } from '../selectors/schema';
import type { OrderItem } from '../types';
import rawConfig from '../../../public/selectors.json';

const CONFIG = rawConfig as ExtractConfig;
const NP = naverPayConfig(CONFIG);

/** 가짜 네이버페이: perPage[i] = (i+1)페이지 항목 수. flaky['페이지'] = 빈 페이지를 줄 횟수. */
function fakeNaverPay(perPage: number[], flaky: Record<number, number> = {}) {
  const requested: string[] = [];
  const left = { ...flaky };
  const fetchPage = async (url: string) => {
    requested.push(url);
    const page = Number(new URLSearchParams(url.split('?')[1]).get('page'));
    const throttled = (left[page] ?? 0) > 0;
    if (throttled) left[page] -= 1;
    const n = throttled ? 0 : (perPage[page - 1] ?? 0);
    const items = Array.from({ length: n }, (_, i) => ({
      _id: `${page}-${i}`, serviceType: 'SIMPLE_PAYMENT',
      status: { name: 'PAYMENT_COMPLETED', text: '결제완료', color: 'BLACK' },
      merchantName: '가맹점', product: { name: `상품${i}`, price: 1000, restAmount: 1000 },
      date: Date.UTC(2024, 0, 1), additionalData: { payId: `pay-${page}-${i}` },
    }));
    return wrapNextData({ props: { pageProps: { dehydratedState: { queries: [
      { queryKey: ['PAYMENT_LIST', String(page)], state: { data: { pages: [{ items, itemCount: n, totalPage: perPage.length, curPage: page }] } } },
    ] } } } });
  };
  return { fetchPage, requested };
}

/** 확장의 네이버페이 수집과 같은 설정으로 crawlOrders를 돌린다. */
async function run(perPage: number[], opts: { flaky?: Record<number, number>; stopAfter?: number; stored?: Set<string>; deps?: Partial<CrawlDeps> } = {}) {
  const fake = fakeNaverPay(perPage, opts.flaky);
  const saved: OrderItem[] = [];
  let pages = 0;
  const outcome = await crawlOrders(
    CONFIG,
    {
      onPage: async (items) => { saved.push(...items); pages += 1; },
      shouldStop: () => opts.stopAfter != null && pages >= opts.stopAfter,
      isSettledPage: opts.stored ? async (items) => items.every((i) => opts.stored!.has(i.orderId)) : undefined,
    },
    {
      fetchPage: fake.fetchPage, wait: async () => {}, backoff: async () => {},
      startYear: 0, firstPageIndex: 1, singleSegment: true,
      buildUrl: (cur) => naverPayListUrl(NP, cur.pageIndex),
      parse: (html) => parseNaverPay(html, CONFIG),
      ...opts.deps,
    },
  );
  return { outcome, saved, requested: fake.requested };
}

describe('네이버페이 수집 (같은 엔진, 한 줄 페이지)', () => {
  it('1페이지부터 마지막 페이지까지 받고 끝낸다 (연도 이동 없음)', async () => {
    const { outcome, saved, requested } = await run([15, 15, 9]);
    expect(saved).toHaveLength(39);
    expect(requested).toEqual(['/pc/history?page=1', '/pc/history?page=2', '/pc/history?page=3']);
    expect(outcome).toMatchObject({ kind: 'done', incremental: false, oldestYearWithOrders: 2024 });
  });

  it('중간 페이지가 잠깐 비면 재시도해서 빠짐없이 받는다', async () => {
    const { saved } = await run([15, 15, 9], { flaky: { 2: 1 } });
    expect(saved).toHaveLength(39);
  });

  it('계속 비면 throttled + 그 페이지부터 이어 받기', async () => {
    const { outcome } = await run([15, 15, 9], { flaky: { 2: 99 } });
    expect(outcome).toMatchObject({ kind: 'throttled', resumeFrom: { year: 0, pageIndex: 2 } });
  });

  it('중지 → 이어 받을 지점(다음 페이지)', async () => {
    const { outcome } = await run([15, 15, 9], { stopAfter: 1 });
    expect(outcome).toMatchObject({ kind: 'stopped', resumeFrom: { year: 0, pageIndex: 2 } });
  });

  it('끝까지 받은 적 있으면 새 결제만 받고 이미 받은 페이지에서 끝낸다', async () => {
    const stored = new Set(Array.from({ length: 15 }, (_, i) => `np-pay-2-${i}`));
    const { outcome, requested } = await run([15, 15, 9], { stored, deps: { historyComplete: true } });
    expect(outcome).toMatchObject({ kind: 'done', incremental: true });
    expect(requested).toHaveLength(2);
  });

  it('결제내역이 0건인 계정도 오류 없이 끝난다', async () => {
    const { outcome } = await run([0]);
    expect(outcome.kind).toBe('done');
  });
});
