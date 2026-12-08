import naverpayScript from '../../content/naverpay.ts?script';

// 네이버페이는 '선택 권한'으로만 연결한다. 업데이트에서 사이트 권한을 그냥 추가하면 크롬이
// 기존 사용자 확장을 끄고 새 권한 승인을 요구한다 → 상당수 이탈. 그래서 원하는 사람만
// 팝업에서 허락하고, 허락하면 그때 결제내역 페이지용 스크립트를 등록한다.

export const NAVERPAY_ORIGINS = ['https://pay.naver.com/*'];
export const NAVERPAY_HISTORY_URL = 'https://pay.naver.com/pc/history';
const SCRIPT_ID = 'naverpay-history';

export function hasNaverPayPermission(): Promise<boolean> {
  return chrome.permissions.contains({ origins: NAVERPAY_ORIGINS });
}

/** 반드시 사용자 클릭(팝업 버튼) 안에서 바로 호출해야 한다. */
export function requestNaverPayPermission(): Promise<boolean> {
  return chrome.permissions.request({ origins: NAVERPAY_ORIGINS });
}

export async function unregisterNaverPayScript(): Promise<void> {
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
}

/** 권한이 있으면 스크립트를 등록(이미 있으면 그대로), 없으면 해제. 등록 여부를 돌려준다. */
export async function ensureNaverPayScript(): Promise<boolean> {
  if (!(await hasNaverPayPermission())) {
    await unregisterNaverPayScript();
    return false;
  }
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  if (existing.length) return true;
  await chrome.scripting.registerContentScripts([{
    id: SCRIPT_ID,
    js: [naverpayScript],
    matches: ['https://pay.naver.com/pc/history*'],
    runAt: 'document_idle',
    persistAcrossSessions: true,
  }]);
  return true;
}
