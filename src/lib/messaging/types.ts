import type { OrderItem } from '../types';

// content script(쿠팡 페이지 origin)는 확장 IndexedDB에 접근할 수 없으므로,
// 파싱 결과를 service worker로 보내 저장한다. 팝업/대시보드는 확장 origin이라 직접 접근.

export interface SaveOrdersMsg {
  type: 'SAVE_ORDERS';
  items: OrderItem[];
}

/** content script는 chrome.tabs 접근이 없어 service worker에 대시보드 열기를 요청한다. */
export interface OpenDashboardMsg {
  type: 'OPEN_DASHBOARD';
}

/** 현재 누적 건수 조회 (수집 전후 차이로 "새로 N건"을 보여주기 위해). */
export interface CountOrdersMsg {
  type: 'COUNT_ORDERS';
}

export type RequestMsg = SaveOrdersMsg | OpenDashboardMsg | CountOrdersMsg;

export interface SaveOrdersResult {
  saved: number;
  /** 저장 후 전체 주문상품 수 */
  total: number;
}
