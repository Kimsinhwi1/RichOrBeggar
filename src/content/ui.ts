// content script가 쿠팡 페이지에 삽입하는 최소 UI (수집 버튼 + 토스트).
// 쿠팡 CSS와 충돌하지 않도록 인라인 스타일 + 높은 z-index 사용.

import { SUPPORT_EMAIL } from '../lib/report';

const BTN_ID = 'coupang-ledger-collect-btn';

export function injectButton(onClick: () => void): void {
  if (document.getElementById(BTN_ID)) return;
  const btn = document.createElement('button');
  btn.id = BTN_ID;
  btn.textContent = '쿠팡 가계부: 내역 가져오기';
  Object.assign(btn.style, {
    position: 'fixed',
    right: '20px',
    bottom: '20px',
    zIndex: '2147483647',
    padding: '12px 18px',
    background: '#ff5000',
    color: '#fff',
    border: 'none',
    borderRadius: '8px',
    fontSize: '14px',
    fontWeight: '700',
    cursor: 'pointer',
    boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
  } satisfies Partial<CSSStyleDeclaration>);
  btn.addEventListener('click', onClick);
  document.body.appendChild(btn);
}

/**
 * 버튼 표시 갱신. 수집 중에는 비활성화하지 않고 "중지" 버튼으로 바꾼다.
 * (사용자가 언제든 멈출 수 있어야 함 — 실사용 제보 반영)
 */
export function setButtonState(label: string, mode: 'idle' | 'stop' = 'idle'): void {
  const btn = document.getElementById(BTN_ID) as HTMLButtonElement | null;
  if (!btn) return;
  btn.disabled = false;
  btn.style.opacity = '1';
  btn.style.background = mode === 'stop' ? '#c0392b' : '#ff5000';
  btn.textContent = label;
}

/**
 * 리뷰 요청 카드 (DESIGN 6.1). 수집 성공 직후 딱 1번만 노출하고,
 * 닫기 쉬운 형태로 만든다 — 강요하면 오히려 역효과.
 */
/**
 * 수집 완료 카드 (온보딩 핵심). "완료"만으로는 사용자가 데이터를 어디서 보는지
 * 몰라 이탈하므로, 대시보드로 바로 가는 버튼을 준다.
 */
export function showResultToast(message: string, onOpen: () => void, sticky = false): void {
  const card = document.createElement('div');
  Object.assign(card.style, {
    position: 'fixed',
    right: '20px',
    bottom: '76px',
    zIndex: '2147483647',
    width: '300px',
    padding: '16px',
    background: '#fff',
    border: '1px solid #eee',
    borderRadius: '12px',
    boxShadow: '0 8px 28px rgba(0,0,0,0.18)',
    fontFamily: 'system-ui, sans-serif',
  } satisfies Partial<CSSStyleDeclaration>);

  const msg = document.createElement('div');
  msg.textContent = message;
  Object.assign(msg.style, { fontSize: '14px', fontWeight: '700', color: '#1a1a1a', marginBottom: '4px' });

  const hint = document.createElement('div');
  hint.textContent = '수집한 내역은 대시보드에서 확인하고 엑셀로 내려받을 수 있어요.';
  Object.assign(hint.style, { fontSize: '12.5px', lineHeight: '1.5', color: '#666', marginBottom: '12px' });

  const open = document.createElement('button');
  open.textContent = '결과 보기 →';
  Object.assign(open.style, {
    width: '100%', padding: '10px', background: '#ff5000', color: '#fff', border: 'none',
    borderRadius: '8px', fontWeight: '800', fontSize: '14px', cursor: 'pointer',
  } satisfies Partial<CSSStyleDeclaration>);
  open.addEventListener('click', () => { onOpen(); card.remove(); });

  const close = document.createElement('button');
  close.textContent = '✕';
  Object.assign(close.style, {
    position: 'absolute', top: '8px', right: '10px', background: 'none', border: 'none',
    color: '#aaa', fontSize: '15px', cursor: 'pointer', lineHeight: '1',
  } satisfies Partial<CSSStyleDeclaration>);
  close.addEventListener('click', () => card.remove());

  card.append(close, msg, hint, open);
  document.body.appendChild(card);
  // 중간에 멈춘 경우엔 "왜 멈췄는지"를 놓치지 않게 닫을 때까지 둔다.
  if (!sticky) setTimeout(() => card.remove(), 15000);
}

/**
 * 수집 실패 카드. 5초 만에 사라지는 토스트 대신, 사용자가 별점 대신 제보할 수 있게
 * "문제 알려주기" 버튼을 함께 준다. 닫기 전까지(최대 30초) 유지.
 */
export function showErrorCard(message: string, onReport: () => void): void {
  const card = document.createElement('div');
  Object.assign(card.style, {
    position: 'fixed',
    right: '20px',
    bottom: '76px',
    zIndex: '2147483647',
    width: '320px',
    padding: '16px',
    background: '#fff',
    border: '1px solid #f3c7c2',
    borderRadius: '12px',
    boxShadow: '0 8px 28px rgba(0,0,0,0.18)',
    fontFamily: 'system-ui, sans-serif',
  } satisfies Partial<CSSStyleDeclaration>);

  const msg = document.createElement('div');
  msg.textContent = message;
  Object.assign(msg.style, { fontSize: '13.5px', fontWeight: '700', color: '#c0392b', lineHeight: '1.5', marginBottom: '6px', paddingRight: '14px' });

  const hint = document.createElement('div');
  // 기본 메일 앱이 없는 PC에선 버튼이 동작하지 않을 수 있어 주소도 함께 보여준다.
  hint.textContent = `알려주시면 빠르게 고치겠습니다. 버튼이 안 열리면 ${SUPPORT_EMAIL} 로 보내주세요.`;
  Object.assign(hint.style, { fontSize: '12.5px', lineHeight: '1.5', color: '#666', marginBottom: '12px' });

  const report = document.createElement('button');
  report.textContent = '문제 알려주기';
  Object.assign(report.style, {
    width: '100%', padding: '10px', background: '#c0392b', color: '#fff', border: 'none',
    borderRadius: '8px', fontWeight: '800', fontSize: '14px', cursor: 'pointer',
  } satisfies Partial<CSSStyleDeclaration>);
  report.addEventListener('click', () => { onReport(); card.remove(); });

  const close = document.createElement('button');
  close.textContent = '✕';
  Object.assign(close.style, {
    position: 'absolute', top: '8px', right: '10px', background: 'none', border: 'none',
    color: '#aaa', fontSize: '15px', cursor: 'pointer', lineHeight: '1',
  } satisfies Partial<CSSStyleDeclaration>);
  close.addEventListener('click', () => card.remove());

  card.append(close, msg, hint, report);
  document.body.appendChild(card);
  setTimeout(() => card.remove(), 30000);
}

export function showReviewPrompt(onReview: () => void, onClose: () => void): void {
  const card = document.createElement('div');
  Object.assign(card.style, {
    position: 'fixed',
    right: '20px',
    bottom: '180px', // 결과 카드(bottom:76) 위에 겹치지 않게
    zIndex: '2147483647',
    width: '320px',
    padding: '18px',
    background: '#fff',
    border: '1px solid #eee',
    borderRadius: '12px',
    boxShadow: '0 8px 28px rgba(0,0,0,0.18)',
    fontFamily: 'system-ui, sans-serif',
  } satisfies Partial<CSSStyleDeclaration>);

  const title = document.createElement('div');
  title.textContent = '도움이 되셨나요?';
  Object.assign(title.style, { fontSize: '15px', fontWeight: '800', marginBottom: '6px', color: '#1a1a1a' });

  const body = document.createElement('div');
  body.textContent = '리뷰 한 줄이 다음 사용자에게 큰 도움이 됩니다. 불편한 점이 있어도 알려주시면 고치겠습니다.';
  Object.assign(body.style, { fontSize: '13px', lineHeight: '1.55', color: '#666', marginBottom: '14px' });

  const row = document.createElement('div');
  Object.assign(row.style, { display: 'flex', gap: '8px' });

  const review = document.createElement('button');
  review.textContent = '리뷰 남기기';
  Object.assign(review.style, {
    flex: '1', padding: '9px', background: '#ff5000', color: '#fff', border: 'none',
    borderRadius: '8px', fontWeight: '700', fontSize: '13px', cursor: 'pointer',
  } satisfies Partial<CSSStyleDeclaration>);
  review.addEventListener('click', () => { onReview(); card.remove(); });

  const close = document.createElement('button');
  close.textContent = '다시 보지 않기';
  Object.assign(close.style, {
    flex: '1', padding: '9px', background: '#fff', color: '#777', border: '1px solid #ddd',
    borderRadius: '8px', fontWeight: '600', fontSize: '13px', cursor: 'pointer',
  } satisfies Partial<CSSStyleDeclaration>);
  close.addEventListener('click', () => { onClose(); card.remove(); });

  row.append(review, close);
  card.append(title, body, row);
  document.body.appendChild(card);
}

export function showToast(message: string, kind: 'ok' | 'error' = 'ok'): void {
  const toast = document.createElement('div');
  toast.textContent = message;
  Object.assign(toast.style, {
    position: 'fixed',
    right: '20px',
    bottom: '76px',
    zIndex: '2147483647',
    maxWidth: '320px',
    padding: '12px 16px',
    background: kind === 'ok' ? '#1f8a3b' : '#c0392b',
    color: '#fff',
    borderRadius: '8px',
    fontSize: '13px',
    lineHeight: '1.4',
    boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
  } satisfies Partial<CSSStyleDeclaration>);
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 5000);
}
