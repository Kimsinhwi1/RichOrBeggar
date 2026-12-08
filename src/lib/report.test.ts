import { describe, it, expect } from 'vitest';
import { buildReportMailto, SUPPORT_EMAIL } from './report';

function decode(url: string) {
  const [addr, qs] = url.replace('mailto:', '').split('?');
  const q = new URLSearchParams(qs);
  return { addr, subject: q.get('subject') ?? '', body: q.get('body') ?? '' };
}

describe('buildReportMailto', () => {
  const now = new Date(Date.UTC(2026, 11, 8, 3, 0));

  it('지원 메일로, 제목에 버전이 들어간다', () => {
    const m = decode(buildReportMailto({ version: '0.2.4', now }));
    expect(m.addr).toBe(SUPPORT_EMAIL);
    expect(m.subject).toBe('[쿠팡 가계부] 문제 제보 (v0.2.4)');
  });

  it('오류가 있으면 본문에 포함', () => {
    const m = decode(buildReportMailto({ version: '0.2.4', error: '주문 목록 경로를 찾지 못했습니다.', now }));
    expect(m.body).toContain('버전: 0.2.4');
    expect(m.body).toContain('오류: 주문 목록 경로를 찾지 못했습니다.');
  });

  it('오류가 없으면 오류 줄이 없다 (일반 문의)', () => {
    expect(decode(buildReportMailto({ version: '0.2.4', now })).body).not.toContain('오류:');
  });

  it('한글·특수문자가 깨지지 않게 인코딩된다', () => {
    const url = buildReportMailto({ version: '0.2.4', error: 'a&b=c?d', now });
    expect(url).not.toMatch(/[가-힣]/); // 원문 한글이 그대로 남지 않음
    expect(decode(url).body).toContain('오류: a&b=c?d');
  });
});
