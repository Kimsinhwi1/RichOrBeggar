// DESIGN 4.2: service worker — IndexedDB 저장, 원격 셀렉터 갱신.
// Phase 1: content script가 보낸 파싱 결과를 Dexie에 저장.

import { getExtractConfig } from '../lib/selectors/loadSelectors';
import { saveOrders, countOrders, db } from '../lib/db/db';
import { classifyItems } from '../lib/category/classify';
import { ensureNaverPayScript, unregisterNaverPayScript, NAVERPAY_ORIGINS } from '../lib/naverpay/registration';
import type { RequestMsg, SaveOrdersMsg, SaveOrdersResult } from '../lib/messaging/types';

const DASHBOARD_URL = 'src/dashboard/index.html';

chrome.runtime.onInstalled.addListener(async () => {
  console.info('[쿠팡 가계부] 설치/업데이트됨');
  try {
    const config = await getExtractConfig();
    console.info('[쿠팡 가계부] 셀렉터 버전:', config.version, 'verified:', config.verified);
  } catch (err) {
    console.warn('[쿠팡 가계부] 셀렉터 초기화 실패:', err);
  }
  void syncNaverPay();
});

// 네이버페이(선택 권한) 스크립트 등록 상태를 권한과 맞춘다.
// 팝업이 권한 창 때문에 닫혀도 여기서 등록되도록 권한 변경 이벤트에도 건다.
function syncNaverPay(): Promise<void> {
  return ensureNaverPayScript()
    .then(() => undefined)
    .catch((err) => console.warn('[쿠팡 가계부] 네이버페이 스크립트 등록 실패:', err));
}
const touchesNaverPay = (p: chrome.permissions.Permissions) =>
  (p.origins ?? []).some((o) => NAVERPAY_ORIGINS.includes(o));

chrome.runtime.onStartup.addListener(() => void syncNaverPay());
chrome.permissions.onAdded.addListener((p) => { if (touchesNaverPay(p)) void syncNaverPay(); });
chrome.permissions.onRemoved.addListener((p) => {
  if (touchesNaverPay(p)) void unregisterNaverPayScript().catch((err) => console.warn('[쿠팡 가계부] 해제 실패:', err));
});

async function handleSave(items: SaveOrdersMsg['items']): Promise<SaveOrdersResult> {
  // DESIGN 3.1: 규칙 기반 자동 분류(사용자 수정 규칙 우선)
  const rules = await db.rules.toArray();
  const saved = await saveOrders(classifyItems(items, rules));
  const total = await countOrders();
  await chrome.storage.local.set({ lastCollectedAt: new Date().toISOString(), lastSaved: saved });
  return { saved, total };
}

chrome.runtime.onMessage.addListener((msg: RequestMsg, _sender, sendResponse) => {
  if (msg.type === 'SAVE_ORDERS') {
    handleSave(msg.items)
      .then(sendResponse)
      .catch((err) => {
        console.error('[쿠팡 가계부] 저장 실패:', err);
        sendResponse({ saved: 0, total: -1 });
      });
    return true; // 비동기 응답
  }
  if (msg.type === 'COUNT_ORDERS') {
    countOrders()
      .then((total) => sendResponse({ total }))
      .catch((err) => {
        console.error('[쿠팡 가계부] 건수 조회 실패:', err);
        sendResponse({ total: -1 });
      });
    return true;
  }
  if (msg.type === 'KNOWN_ORDER_IDS') {
    db.orders
      .where('orderId')
      .anyOf(msg.orderIds)
      .toArray()
      .then((rows) => sendResponse({ known: [...new Set(rows.map((r) => r.orderId))] }))
      .catch((err) => {
        // 실패 시 '모르는 주문'으로 답해 건너뛰지 않게 한다(안전한 쪽 = 다시 받기).
        console.error('[쿠팡 가계부] 저장 여부 조회 실패:', err);
        sendResponse({ known: [] });
      });
    return true;
  }
  if (msg.type === 'OPEN_DASHBOARD') {
    chrome.tabs.create({ url: chrome.runtime.getURL(DASHBOARD_URL) });
    return false;
  }
  return false;
});

// TODO(Phase 3): chrome.alarms로 주 1회 백그라운드 수집
