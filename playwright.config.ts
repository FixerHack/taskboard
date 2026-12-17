import { defineConfig, devices } from '@playwright/test';

// E2E проти production-збірки з base path як на GitHub Pages.
export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  use: {
    actionTimeout: 10_000,
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:4180/taskboard/',
    locale: 'uk-UA',
    // Дозволяє використати вже встановлений Chromium замість завантаження нового.
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  webServer: {
    command: 'node node_modules/vite/bin/vite.js preview --port 4180 --strictPort --bypass-lock',
    env: { BASE_PATH: '/taskboard/' },
    url: 'http://localhost:4180/taskboard/',
    reuseExistingServer: false,
  },
});
