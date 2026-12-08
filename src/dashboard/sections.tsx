// 대시보드 구성 요소: 요약·월별 차트·카테고리별 지출·주문 표.

import type { OrderItem } from '../lib/types';
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from 'recharts';
import type { OrderSummary } from '../lib/aggregate/byOrder';
import { summarizeByMonth, monthlyAverage } from '../lib/aggregate/byMonth';

export const won = (n: number) => n.toLocaleString('ko-KR') + '원';

export function Summary(props: {
  itemCount: number;
  orderCount: number;
  total: number;
  canceledCount: number;
  onExport: () => void;
  onExportXlsx: () => void | Promise<void>;
}) {
  return (
    <section style={{ display: 'flex', gap: 24, alignItems: 'center', margin: '16px 0 24px' }}>
      <Stat label="주문 수" value={`${props.orderCount}건`} />
      <Stat label="상품 수" value={`${props.itemCount}건`} />
      <Stat
        label={props.canceledCount > 0 ? `총 지출 (취소 ${props.canceledCount}건 제외)` : '총 지출'}
        value={won(props.total)}
      />
      <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
        <button onClick={props.onExport} style={exportBtn('#fff', '#ff5000', '1px solid #ff5000')}>
          CSV
        </button>
        <button onClick={() => void props.onExportXlsx()} style={exportBtn('#ff5000', '#fff', 'none')}>
          엑셀(XLSX) 다운로드
        </button>
      </div>
    </section>
  );
}

function exportBtn(bg: string, color: string, border: string): React.CSSProperties {
  return { padding: '10px 16px', background: bg, color, border, borderRadius: 8, fontWeight: 700, cursor: 'pointer' };
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div style={{ fontSize: 12, color: '#888' }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700 }}>{value}</div>
    </div>
  );
}

/** DESIGN 3.1: 월별 지출 막대그래프 (취소 제외). */
export function MonthlyChart({ items }: { items: OrderItem[] }) {
  const months = summarizeByMonth(items);
  if (months.length === 0) return null;

  return (
    <section style={{ margin: '0 0 30px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 12 }}>
        <h2 style={{ fontSize: 16, margin: 0 }}>월별 지출</h2>
        <span style={{ fontSize: 13, color: '#888' }}>월평균 {won(monthlyAverage(months))}</span>
      </div>
      <div style={{ height: 240 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={months} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eee" />
            <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#888' }} axisLine={false} tickLine={false} />
            <YAxis
              tickFormatter={(v: number) => (v >= 10000 ? `${Math.round(v / 10000)}만` : String(v))}
              tick={{ fontSize: 12, fill: '#888' }}
              axisLine={false}
              tickLine={false}
              width={48}
            />
            <Tooltip formatter={(v: number) => [won(v), '지출']} cursor={{ fill: '#fff4ee' }} />
            <Bar dataKey="total" fill="#ff5000" radius={[4, 4, 0, 0]} maxBarSize={56} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

/** DESIGN 3.1: 카테고리별 지출 (규칙 기반 자동 분류 결과). */
export function CategoryBreakdown({ items }: { items: OrderItem[] }) {
  const byCategory = new Map<string, number>();
  for (const i of items) {
    const key = i.category ?? '기타';
    byCategory.set(key, (byCategory.get(key) ?? 0) + i.totalPrice + i.shippingFee);
  }
  const rows = [...byCategory.entries()].sort((a, b) => b[1] - a[1]);
  const max = rows[0]?.[1] ?? 1;

  return (
    <section style={{ margin: '0 0 28px' }}>
      <h2 style={{ fontSize: 16, margin: '0 0 12px' }}>카테고리별 지출</h2>
      {rows.map(([name, amount]) => (
        <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 7 }}>
          <div style={{ width: 92, fontSize: 14, color: '#444' }}>{name}</div>
          <div style={{ flex: 1, background: '#f2f2f2', borderRadius: 4, height: 18 }}>
            <div style={{ width: `${(amount / max) * 100}%`, background: '#ff5000', height: '100%', borderRadius: 4 }} />
          </div>
          <div style={{ width: 110, textAlign: 'right', fontSize: 14, fontWeight: 600 }}>{won(amount)}</div>
        </div>
      ))}
    </section>
  );
}

export function OrderTable({ summaries }: { summaries: OrderSummary[] }) {
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
      <thead>
        <tr style={{ borderBottom: '2px solid #eee', textAlign: 'left' }}>
          <th style={{ padding: 8 }}>주문일</th>
          <th style={{ padding: 8 }}>주문번호</th>
          <th style={{ padding: 8 }}>상품 수</th>
          <th style={{ padding: 8, textAlign: 'right' }}>합산 금액</th>
          <th style={{ padding: 8 }}>상태</th>
        </tr>
      </thead>
      <tbody>
        {summaries.map((s) => (
          <tr key={s.orderId} style={{ borderBottom: '1px solid #f2f2f2' }}>
            <td style={{ padding: 8 }}>{s.orderedAt}</td>
            <td style={{ padding: 8, fontFamily: 'monospace' }}>{s.orderId}</td>
            <td style={{ padding: 8 }}>{s.itemCount}</td>
            <td style={{ padding: 8, textAlign: 'right' }}>{won(s.totalAmount)}</td>
            <td style={{ padding: 8 }}>{s.status}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
