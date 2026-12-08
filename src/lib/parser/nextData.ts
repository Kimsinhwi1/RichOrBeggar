// Next.js 페이지의 <script id="__NEXT_DATA__"> JSON을 꺼낸다 (쿠팡·네이버페이 공용).

/** HTML에서 scriptId script의 JSON을 추출·파싱. 실패 시 null. */
export function extractJson(html: string, scriptId: string): unknown | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const raw = doc.getElementById(scriptId)?.textContent;
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
