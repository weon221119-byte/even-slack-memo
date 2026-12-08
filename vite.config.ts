import { defineConfig } from 'vite';

// base: './' so the bundle works from a GitHub Pages project subpath
// (https://weon221119-byte.github.io/even-slack-memo/) and from any WebView.
// The Even Hub SDK is bundled in (no CDN), so nothing external can fail to load.
export default defineConfig({
  base: './',
  build: {
    outDir: 'docs',
    emptyOutDir: true,
    target: 'es2019',
    sourcemap: false,
    assetsInlineLimit: 4096,
  },
  server: {
    host: true,
  },
});
