import { describe, it, expect } from 'vitest';
import { toCsv } from './toCsv';
import type { OrderItem } from '../types';

function item(over: Partial<OrderItem>): OrderItem {
  return {
    id: 'o-1',
    profile: '기본',
    orderId: '111',
    orderedAt: '2026-06-30',
    productName: '바나나',
    quantity: 2,
    unitPrice: 4500,
    totalPrice: 9000,
    shippingFee: 0,
    status: '배송완료',
    canceled: false,
    category: null,
    categorySource: null,
    collectedAt: '2026-07-02T00:00:00.000Z',
    ...over,
  };
}

const CRLF = String.fromCharCode(13, 10);

describe('toCsv', () => {
  it('BOM + 헤더 + CRLF 행 구성 (배송비 컬럼 포함)', () => {
    const csv = toCsv([item({ shippingFee: 3000 })]);
    expect(csv.startsWith('﻿')).toBe(true);
    const [header, row] = csv.slice(1).split('\r\n');
    expect(header).toBe('날짜,주문번호,상품명,수량,금액,배송비,상태,구매처');
    expect(row).toBe('2026-06-30,111,바나나,2,9000,3000,배송완료,쿠팡');
  });

  it('쉼표·따옴표·개행 포함 상품명 이스케이프', () => {
    const csv = toCsv([item({ productName: '사과, "특가"\n한정' })]);
    const row = csv.slice(1).split('\r\n')[1];
    expect(row).toContain('"사과, ""특가""\n한정"');
  });

  it('구매처: 네이버페이는 가맹점명, 옛 데이터(출처 없음)는 쿠팡', () => {
    const csv = toCsv([item({ platform: 'naverpay', merchant: '올리브영' }), item({})]);
    const [, np, cp] = csv.slice(1).split(CRLF);
    expect(np.endsWith(',올리브영')).toBe(true);
    expect(cp.endsWith(',쿠팡')).toBe(true);
  });

  it('빈 목록도 헤더만 반환', () => {
    const csv = toCsv([]);
    expect(csv).toBe('﻿날짜,주문번호,상품명,수량,금액,배송비,상태,구매처');
  });
});
