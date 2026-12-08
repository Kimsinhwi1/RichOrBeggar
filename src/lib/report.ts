// "문제 알려주기" — 사용자가 별점 대신 제보를 보내도록 메일 링크를 만든다.
// 주문 내역 등 개인 데이터는 넣지 않는다(DESIGN 로컬 우선). 버전·시각·오류 메시지만.

/** 스토어·개인정보처리방침에 이미 공개된 지원 메일 */
export const SUPPORT_EMAIL = 'th280140@gmail.com';

export interface ReportContext {
  version: string;
  /** 수집 실패 시의 오류 메시지 (없으면 일반 문의) */
  error?: string;
  /** 결정론적 테스트용 */
  now?: Date;
}

/** 버전·오류가 미리 채워진 mailto 링크 */
export function buildReportMailto({ version, error, now = new Date() }: ReportContext): string {
  const subject = `[쿠팡 가계부] 문제 제보 (v${version})`;
  const lines = [
    '어떤 문제가 있었는지 적어주세요 (예: 어떤 화면에서, 무엇을 눌렀을 때):',
    '',
    '',
    '---',
    `버전: ${version}`,
    `시각: ${now.toLocaleString('ko-KR')}`,
  ];
  if (error) lines.push(`오류: ${error}`);
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join('\n'))}`;
}

/** 확장 컨텍스트에서 현재 버전으로 링크 생성 */
export function reportMailto(error?: string): string {
  return buildReportMailto({ version: chrome.runtime.getManifest().version, error });
}
