/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'node:path';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import manifest from './src/manifest.config';

/**
 * crxjs는 동적 등록 스크립트(네이버페이)가 어디서 돌지 몰라 그 청크를 '모든 사이트'에
 * web_accessible로 공개한다. 그러면 아무 사이트나 이 확장 설치 여부를 알아낼 수 있어,
 * 빌드 후 네이버페이 결제내역 출처로만 좁힌다. (권한 경고와는 무관 — 노출 범위 최소화)
 */
function narrowDynamicScriptExposure(): Plugin {
  const ALL = new Set(['<all_urls>', 'http://*/*', 'https://*/*']);
  return {
    name: 'narrow-dynamic-script-exposure',
    apply: 'build',
    closeBundle() {
      const file = resolve(__dirname, 'dist/manifest.json');
      if (!existsSync(file)) return;
      const m = JSON.parse(readFileSync(file, 'utf8'));
      for (const war of m.web_accessible_resources ?? []) {
        if ((war.matches ?? []).some((x: string) => ALL.has(x))) war.matches = ['https://pay.naver.com/*'];
      }
      writeFileSync(file, JSON.stringify(m, null, 2));
    },
  };
}

// Vite + @crxjs/vite-plugin 기반 MV3 빌드 설정 (DESIGN 4.1)
export default defineConfig({
  resolve: {
    alias: { '@': resolve(__dirname, 'src') },
  },
  plugins: [react(), crx({ manifest }), narrowDynamicScriptExposure()],
  build: {
    rollupOptions: {
      // 대시보드는 web_accessible_resources로만 참조돼 crxjs가 script 태그를
      // 자동 변환하지 않는다. Vite 진입점으로 명시해 빌드 시 변환·번들되게 한다.
      input: { dashboard: resolve(__dirname, 'src/dashboard/index.html') },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
  },
});
