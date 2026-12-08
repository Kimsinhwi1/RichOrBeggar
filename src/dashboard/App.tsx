// DESIGN 4.2 / 3.1: dashboard — 주문번호 합산 뷰 + CSV 내보내기.
// Phase 1 무료 기능. 차트(Recharts)·규칙 분류는 Phase 2에서.

import { useEffect, useState } from 'react';
import { PLATFORM_LABEL, platformOf, type OrderItem, type Platform } from '../lib/types';
import { getAllOrders } from '../lib/db/db';
import { summarizeByOrder, totalSpent, spentItems, isCanceled, type OrderSummary } from '../lib/aggregate/byOrder';
import { Summary, MonthlyChart, CategoryBreakdown, OrderTable } from './sections';
import { toCsv } from '../lib/export/toCsv';
import { downloadText } from '../lib/export/download';
import { reportMailto, SUPPORT_EMAIL } from '../lib/report';

const ALL = '전체';

export function App() {
  const [items, setItems] = useState<OrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState(ALL);
  const [platform, setPlatform] = useState<Platform | typeof ALL>(ALL);

  const load = () => {
    setLoading(true);
    setError(null);
    getAllOrders()
      .then((rows) => {
        console.debug('[대시보드] 로드된 주문상품:', rows.length);
        setItems(rows);
      })
      .catch((err) => {
        console.error('[대시보드] 불러오기 실패:', err);
        setError(String(err));
      })
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const profiles = [ALL, ...new Set(items.map((i) => i.profile || '기본'))];
  const platforms = [...new Set(items.map(platformOf))];
  const shown = items.filter(
    (i) => (profile === ALL || (i.profile || '기본') === profile) && (platform === ALL || platformOf(i) === platform),
  );
  const summaries: OrderSummary[] = summarizeByOrder(shown);

  return (
    <main style={{ padding: 24, fontFamily: 'system-ui, sans-serif', maxWidth: 960, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <h1 style={{ fontSize: 22, flex: 1 }}>쿠팡 가계부 대시보드</h1>
        {profiles.length > 2 && (
          <select value={profile} onChange={(e) => setProfile(e.target.value)} style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid #ccc' }}>
            {profiles.map((p) => (
              <option key={p} value={p}>{p === ALL ? '전체 프로필' : p}</option>
            ))}
          </select>
        )}
        {platforms.length > 1 && (
          <select value={platform} onChange={(e) => setPlatform(e.target.value as Platform | typeof ALL)} style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid #ccc' }}>
            <option value={ALL}>쿠팡 + 네이버페이 합계</option>
            {platforms.map((p) => (
              <option key={p} value={p}>{PLATFORM_LABEL[p]}만</option>
            ))}
          </select>
        )}
        <button onClick={load} style={{ padding: '6px 12px', borderRadius: 6, border: '1px solid #ccc', background: '#fff', cursor: 'pointer' }}>
          새로고침
        </button>
      </div>

      {error ? (
        <p style={{ color: '#c0392b' }}>불러오기 오류: {error}</p>
      ) : loading ? (
        <p style={{ color: '#555' }}>불러오는 중…</p>
      ) : shown.length === 0 ? (
        <p style={{ color: '#555' }}>
          아직 수집된 내역이 없습니다. 쿠팡 주문목록(또는 네이버페이 결제내역) 페이지에서 "내역 가져오기" 버튼을 누른 뒤 새로고침하세요.
        </p>
      ) : (
        <>
          <Summary
            itemCount={shown.length}
            orderCount={summaries.length}
            total={totalSpent(shown)}
            canceledCount={shown.filter(isCanceled).length}
            onExport={() => downloadText(`${fileBase(profile, platform === ALL && platforms.length === 1 ? platforms[0] : platform)}.csv`, toCsv(shown))}
            onExportXlsx={async () => {
              // SheetJS는 무거우므로 실제로 내려받을 때만 로드(별도 청크).
              const { downloadXlsx } = await import('../lib/export/toXlsx');
              downloadXlsx(`${fileBase(profile, platform === ALL && platforms.length === 1 ? platforms[0] : platform)}.xlsx`, shown);
            }}
          />
          <MonthlyChart items={shown} />
          <CategoryBreakdown items={spentItems(shown)} />
          <OrderTable summaries={summaries} />
        </>
      )}
      <footer style={{ marginTop: 40, paddingTop: 16, borderTop: '1px solid #eee', textAlign: 'center', fontSize: 13, color: '#999' }}>
        내역이 빠졌거나 숫자가 이상한가요?{' '}
        <a href={reportMailto()} target="_blank" rel="noopener" style={{ color: '#ff5000' }}>
          문제 알려주기
        </a>
        <span style={{ color: '#bbb' }}> ({SUPPORT_EMAIL})</span>
      </footer>
    </main>
  );
}

function fileBase(profile: string, platform: string): string {
  const src = platform === 'naverpay' ? 'naverpay' : platform === 'coupang' ? 'coupang' : 'shopping';
  return `${src}-orders${profile === ALL ? '' : `-${profile}`}`;
}
