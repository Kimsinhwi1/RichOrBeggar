import type { ExtractConfig, NaverPayConfig } from '../selectors/schema';
import bundled from '../../../public/selectors.json';

// 원격 설정이 구버전(네이버페이 항목 없음)이어도 동작하도록, 번들된 설정을 기본값으로 쓴다.
export const DEFAULT_NAVERPAY_CONFIG = (bundled as ExtractConfig).naverpay as NaverPayConfig;

export function naverPayConfig(cfg: ExtractConfig): NaverPayConfig {
  return cfg.naverpay ?? DEFAULT_NAVERPAY_CONFIG;
}

/** 결제내역 페이지 URL (같은 출처 상대경로, 1부터 시작) */
export function naverPayListUrl(np: NaverPayConfig, page: number): string {
  return `${np.listUrl}?${np.pageParam}=${page}`;
}
