import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
const sha = (process.env.VERCEL_GIT_COMMIT_SHA ?? (() => { try { return execSync('git rev-parse HEAD').toString(); } catch { return ''; } })()).slice(0, 7) || 'dev';

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(`v${pkg.version} · ${sha}`),
    __APP_BUILT__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt', // a new version waits for "Reload" (main.tsx) instead of reloading under the person mid-sentence
      includeAssets: ['icons/app-v3.svg', 'icons/app-v3-32.png', 'icons/app-v3-apple-180.png'],
      manifest: {
        name: 'Noted.',
        short_name: 'Noted.',
        description: 'Personal notebook stored in Google Drive',
        theme_color: '#0a0a0c',
        background_color: '#000000',
        display: 'standalone',
        start_url: '/',
        // Android: JNote appears in the Share sheet and receives the shared link/text.
        share_target: { action: '/capture', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } },
        icons: [
          // Made by `npm run icons` (tools/make-icons.mjs): pure black, one white line glyph, like James's other apps.
          { src: 'icons/app-v3-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/app-v3-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/app-v3-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icons/app-v3.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        // Google APIs are never cached by the service worker; offline data comes from IndexedDB (Phase 1).
        navigateFallbackDenylist: [/^\/api\//, /^\/privacy/],
        // The PDF reader's worker is large and only needed when reading PDFs: cache it the first time it is used.
        runtimeCaching: [{ urlPattern: /\/assets\/pdf\.worker.*\.mjs$/, handler: 'CacheFirst', options: { cacheName: 'pdf-worker' } }],
      },
    }),
  ],
  test: {
    environment: 'node',
  },
});
