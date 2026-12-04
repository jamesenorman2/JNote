import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'favicon-32.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'JNote',
        short_name: 'JNote',
        description: 'Personal notebook stored in Google Drive',
        theme_color: '#0a0a0c',
        background_color: '#000000',
        display: 'standalone',
        start_url: '/',
        // Android: JNote appears in the Share sheet and receives the shared link/text.
        share_target: { action: '/capture', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } },
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        // Google APIs are never cached by the service worker; offline data comes from IndexedDB (Phase 1).
        navigateFallbackDenylist: [/^\/api\//],
        // The PDF reader's worker is large and only needed when reading PDFs: cache it the first time it is used.
        runtimeCaching: [{ urlPattern: /\/assets\/pdf\.worker.*\.mjs$/, handler: 'CacheFirst', options: { cacheName: 'pdf-worker' } }],
      },
    }),
  ],
  test: {
    environment: 'node',
  },
});
