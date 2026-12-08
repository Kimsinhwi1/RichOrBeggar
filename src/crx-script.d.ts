// @crxjs/vite-plugin: `import path from './x.ts?script'` → chrome.scripting에 넘길 빌드 산출물 경로
declare module '*?script' {
  const src: string;
  export default src;
}
