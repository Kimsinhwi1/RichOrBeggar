// 네이버페이 결제내역 페이지 진입점.
// 기존 사용자의 확장이 꺼지지 않도록 manifest에 넣지 않고, 사용자가 팝업에서 네이버페이
// 권한(선택 권한)을 허락하면 그때 chrome.scripting으로 등록된다 (lib/naverpay/registration).

import { collectNaverPay } from './collect';
import { runCollector } from './runner';

const isHistoryPage = () => location.hostname === 'pay.naver.com' && location.pathname.startsWith('/pc/history');

if (isHistoryPage()) {
  runCollector({
    platform: 'naverpay',
    collect: collectNaverPay,
    stateKey: (profile) => `crawlState:naverpay:${profile}`,
    progressLabel: (p) => `${p.pageIndex}${p.totalPages ? `/${p.totalPages}` : ''}페이지 · ${p.itemsFound}건`,
  });
}
