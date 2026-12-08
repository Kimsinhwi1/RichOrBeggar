// 쿠팡 주문목록 페이지 진입점 (manifest content_scripts — mc.coupang.com).
// 2026-12: 기본 목록이 최근 6개월만 보여줘 연도별로 거슬러 올라가며 수집한다.

import { collectCoupang } from './collect';
import { runCollector } from './runner';

const isOrderListPage = () => location.hostname === 'mc.coupang.com' && /order/i.test(location.pathname);

if (isOrderListPage()) {
  // 구버전(화면 이동 방식)이 남긴 진행 상태는 더 이상 쓰지 않으므로 정리한다.
  void chrome.storage.local.remove('collectSession');
  runCollector({
    platform: 'coupang',
    collect: collectCoupang,
    // 쿠팡은 v0.2.5부터 쓰던 키를 그대로 유지(기존 사용자의 이어 받기·빠른 업데이트 상태 보존)
    stateKey: (profile) => `crawlState:${profile}`,
    progressLabel: (p) => `${p.year}년 · ${p.pagesDone}페이지 · ${p.itemsFound}건`,
  });
} else {
  console.info('[쿠팡 가계부] 주문목록 페이지가 아니어서 버튼을 표시하지 않습니다:', location.href);
}
