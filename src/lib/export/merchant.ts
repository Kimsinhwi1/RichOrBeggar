import { PLATFORM_LABEL, platformOf, type OrderItem } from '../types';

/** 구매처 표시: 가맹점명이 있으면 그것(네이버페이 → 올리브영 등), 없으면 출처(쿠팡). */
export function merchantOf(item: OrderItem): string {
  return item.merchant || PLATFORM_LABEL[platformOf(item)];
}
