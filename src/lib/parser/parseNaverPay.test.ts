import { describe, it, expect } from 'vitest';
import { parseNaverPay } from './parseNaverPay';
import { wrapNextData } from './fixtures/synthetic';
import type { ExtractConfig } from '../selectors/schema';
import rawConfig from '../../../public/selectors.json';

const CONFIG = rawConfig as ExtractConfig;
const OPTS = { collectedAt: '2026-12-08T00:00:00.000Z' };

/** 실제 구조(2026-12 정찰)를 따른 가짜 결제내역 항목 */
function item(over: Record<string, unknown> = {}, status = { name: 'PAYMENT_COMPLETED', text: '결제완료' }) {
  return {
    _id: 'p1',
    serviceType: 'SIMPLE_PAYMENT',
    status: { ...status, color: 'BLACK' },
    merchantNo: 'm1',
    merchantName: '올리브영',
    product: { name: '헤어 고정핀', imgUrl: '', infoUrl: '', price: 14900, restAmount: 14900 },
    buttons: [],
    date: Date.UTC(2021, 11, 31),
    productDetailUrl: '',
    orderDetailUrl: '',
    additionalData: { payId: 'pay1', primaryPayMeansCode: 'ODADCCARD' },
    ...over,
  };
}

/** queries 배열 순서를 일부러 섞어 '이름으로 찾기'를 검증한다 */
function page(items: unknown[], cur = 1, total = 48) {
  return wrapNextData({
    props: { pageProps: { dehydratedState: { queries: [
      { queryKey: ['COUPON_COUNT'], state: { data: { count: 1 } } },
      { queryKey: ['PAYMENT_LIST', String(cur)], state: { data: { pages: [{ type: 'x', success: true, items, itemCount: items.length, totalPage: total, curPage: cur }] } } },
    ] } } },
  });
}

describe('parseNaverPay', () => {
  it('결제내역 쿼리를 순서가 아니라 이름(PAYMENT_LIST)으로 찾는다', () => {
    const r = parseNaverPay(page([item()]), CONFIG, OPTS);
    expect(r.aborted).toBe(false);
    expect(r.items).toHaveLength(1);
  });

  it('필드 매핑: 출처·가맹점·결제수단·날짜·한글 상태', () => {
    const [it0] = parseNaverPay(page([item()]), CONFIG, OPTS).items;
    expect(it0).toMatchObject({
      id: 'naverpay-p1',
      platform: 'naverpay',
      merchant: '올리브영',
      payMethod: '카드',
      orderId: 'np-pay1',
      orderedAt: '2021-12-31',
      productName: '헤어 고정핀',
      totalPrice: 14900,
      status: '결제완료',
      canceled: false,
    });
  });

  it('전액 취소는 상태로 판별 — "취소완료"처럼 restAmount가 원금 그대로여도', () => {
    const r = parseNaverPay(page([
      item({ _id: 'a', product: { name: 'A', price: 5000, restAmount: 0 } }, { name: 'CANCELLED', text: '결제취소' }),
      item({ _id: 'b', product: { name: 'B', price: 7000, restAmount: 7000 } }, { name: 'CANCELLED', text: '취소완료' }),
    ]), CONFIG, OPTS);
    expect(r.items.map((i) => i.canceled)).toEqual([true, true]);
  });

  it('부분취소는 남은 금액(restAmount)이 실제 지출', () => {
    const [i] = parseNaverPay(page([
      item({ product: { name: 'C', price: 30000, restAmount: 12000 } }, { name: 'PARTIALLY_CANCELLED', text: '부분취소' }),
    ]), CONFIG, OPTS).items;
    expect(i.totalPrice).toBe(12000);
    expect(i.canceled).toBe(false);
  });

  it('페이머니 충전(CHARGE)은 지출이 아니라 수집하지 않는다', () => {
    const r = parseNaverPay(page([item({ _id: 'c', serviceType: 'CHARGE' }), item({ _id: 'd' })]), CONFIG, OPTS);
    expect(r.items.map((i) => i.id)).toEqual(['naverpay-d']);
    expect(r.orderCount).toBe(2); // 빈 페이지로 오판하지 않도록 원본 건수는 유지
  });

  it('결제수단 코드가 없으면 비워둔다(714건 중 72%가 없음)', () => {
    const [i] = parseNaverPay(page([item({ additionalData: { payId: 'x' } })]), CONFIG, OPTS).items;
    expect(i.payMethod).toBeUndefined();
  });

  it('페이지 정보: 전체 페이지 수와 다음 페이지', () => {
    expect(parseNaverPay(page([item()], 1, 48), CONFIG, OPTS)).toMatchObject({ totalPages: 48, pageInfo: { hasNext: true, nextPageIndex: 2 } });
    expect(parseNaverPay(page([item()], 48, 48), CONFIG, OPTS).pageInfo).toEqual({ hasNext: false, nextPageIndex: null });
  });

  it('빈 페이지는 중단이 아니다 (수집 엔진이 재시도 여부를 판단)', () => {
    const r = parseNaverPay(page([], 3, 48), CONFIG, OPTS);
    expect(r.aborted).toBe(false);
    expect(r.orderCount).toBe(0);
  });

  it('결제내역 쿼리가 없으면 구조 변경으로 중단', () => {
    const html = wrapNextData({ props: { pageProps: { dehydratedState: { queries: [{ queryKey: ['OTHER'], state: {} }] } } } });
    expect(parseNaverPay(html, CONFIG, OPTS).aborted).toBe(true);
  });

  it('구버전 원격 설정(네이버페이 항목 없음)이어도 번들 기본값으로 동작', () => {
    const legacy = { ...CONFIG, naverpay: undefined } as ExtractConfig;
    expect(parseNaverPay(page([item()]), legacy, OPTS).items).toHaveLength(1);
  });
});
