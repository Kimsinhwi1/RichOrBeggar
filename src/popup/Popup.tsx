// DESIGN 4.2: popup — 수집 상태 + 프로필(계정) 선택 + 대시보드 열기 + 네이버페이 연결.

import { useEffect, useState } from 'react';
import { countOrders } from '../lib/db/db';
import { getActiveProfile, setActiveProfile } from '../lib/profile';
import { reportMailto, SUPPORT_EMAIL } from '../lib/report';
import {
  hasNaverPayPermission, requestNaverPayPermission, ensureNaverPayScript, NAVERPAY_HISTORY_URL,
} from '../lib/naverpay/registration';

const ORDER_URL = 'https://mc.coupang.com/ssr/desktop/order/list';

export function Popup() {
  const [count, setCount] = useState<number | null>(null);
  const [profile, setProfile] = useState('');
  const [saved, setSaved] = useState(false);
  const [naverOn, setNaverOn] = useState<boolean | null>(null);
  const [naverError, setNaverError] = useState('');

  useEffect(() => {
    countOrders().then(setCount);
    getActiveProfile().then(setProfile);
    hasNaverPayPermission().then(setNaverOn);
  }, []);

  const apply = async () => {
    const v = await setActiveProfile(profile);
    setProfile(v);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };

  const openDashboard = () => chrome.tabs.create({ url: chrome.runtime.getURL('src/dashboard/index.html') });
  const openOrders = () => chrome.tabs.create({ url: ORDER_URL });
  const openNaverPay = () => chrome.tabs.create({ url: NAVERPAY_HISTORY_URL });

  // 권한 요청은 클릭 직후 첫 비동기 호출이어야 한다(사용자 제스처). 등록은 service worker도
  // 권한 변경 이벤트로 처리하므로, 권한 창 때문에 팝업이 닫혀도 연결은 완료된다.
  const connectNaverPay = async () => {
    setNaverError('');
    try {
      const granted = await requestNaverPayPermission();
      if (!granted) return;
      await ensureNaverPayScript();
      setNaverOn(true);
      openNaverPay();
    } catch (err) {
      console.error('[쿠팡 가계부] 네이버페이 연결 실패:', err);
      setNaverError('연결하지 못했어요. 잠시 후 다시 시도해주세요.');
    }
  };

  return (
    <div style={{ padding: 16, fontFamily: 'system-ui, sans-serif' }}>
      <h1 style={{ fontSize: 15, margin: '0 0 4px' }}>쿠팡 가계부</h1>
      <p style={{ fontSize: 12, color: '#666', margin: '0 0 12px' }}>누적 {count ?? '…'}건</p>

      <label style={{ fontSize: 12, color: '#444', fontWeight: 700 }}>프로필 (계정 구분)</label>
      <div style={{ display: 'flex', gap: 6, margin: '4px 0 6px' }}>
        <input
          value={profile}
          onChange={(e) => setProfile(e.target.value)}
          placeholder="예: A업장"
          style={{ flex: 1, padding: 7, border: '1px solid #ccc', borderRadius: 6, fontSize: 13 }}
        />
        <button onClick={apply} style={{ padding: '7px 10px', borderRadius: 6, border: '1px solid #ccc', background: '#fff', cursor: 'pointer' }}>
          {saved ? '✓' : '저장'}
        </button>
      </div>
      <p style={{ fontSize: 11, color: '#999', margin: '0 0 12px' }}>
        계정을 바꿔 로그인했다면 수집 전에 프로필 이름을 바꾸세요. 대시보드에서 프로필별로 나눠 볼 수 있어요.
      </p>

      <button onClick={openOrders} style={btn('#ff5000')}>쿠팡 주문목록 열기</button>
      <div style={{ height: 8 }} />
      {naverOn ? (
        <button onClick={openNaverPay} style={btn('#03c75a')}>네이버페이 결제내역 열기</button>
      ) : (
        <>
          <button onClick={() => void connectNaverPay()} style={btn('#03c75a')} disabled={naverOn === null}>
            네이버페이도 가져오기
          </button>
          <p style={{ fontSize: 11, color: '#999', margin: '4px 0 0' }}>
            누르면 네이버페이 결제내역 페이지 접근 권한을 묻습니다. 그 페이지에서만 동작해요.
          </p>
        </>
      )}
      {naverError && <p style={{ fontSize: 11, color: '#c0392b', margin: '4px 0 0' }}>{naverError}</p>}
      <div style={{ height: 8 }} />
      <button onClick={openDashboard} style={btn('#333')}>대시보드 열기</button>
      <a
        href={reportMailto()}
        target="_blank"
        rel="noopener"
        title={SUPPORT_EMAIL}
        style={{ display: 'block', marginTop: 12, fontSize: 11.5, color: '#999', textAlign: 'center' }}
      >
        문제가 있나요? 알려주세요
      </a>
    </div>
  );
}

function btn(bg: string): React.CSSProperties {
  return { width: '100%', padding: 10, background: bg, color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, cursor: 'pointer' };
}
