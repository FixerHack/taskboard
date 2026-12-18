import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';

const base = process.env.BASE_PATH ?? '/';

/** Сервер синхронізації з налаштувань збірки: його адресу додаємо в CSP (connect-src). */
function syncOrigin(): string | null {
  try {
    return process.env.VITE_SYNC_URL ? new URL(process.env.VITE_SYNC_URL).origin : null;
  } catch {
    return null;
  }
}

export default defineConfig({
  base,
  plugins: [
    preact(),
    {
      name: 'csp-sync-origin',
      transformIndexHtml(html: string) {
        const origin = syncOrigin();
        return origin ? html.replace('https://*.workers.dev', `https://*.workers.dev ${origin}`) : html;
      },
    },
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null,
      scope: base,
      manifest: {
        name: 'TaskBoard',
        short_name: 'TaskBoard',
        description: 'Local-first трекер завдань для команди',
        theme_color: '#4f46e5',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: base,
        scope: base,
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,json}'],
        navigateFallback: 'index.html',
        // Сторінка повернення з входу Google має відкриватися сама, а не як застосунок
        navigateFallbackDenylist: [/oauth\.html/, /\/guide\//],
      },
    }),
  ],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  worker: { format: 'es' },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
  },
});
