import { defineConfig, devices } from '@playwright/test';

// E2E проти production-збірки з base path як на GitHub Pages.
// PW_BASE_URL=https://<user>.github.io/<repo>/ — прогін проти задеплоєного сайту.
const remote = process.env.PW_BASE_URL;

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  use: {
    actionTimeout: 10_000,
    ...devices['Desktop Chrome'],
    baseURL: remote ?? 'http://localhost:4180/taskboard/',
    locale: 'uk-UA',
    // Дозволяє використати вже встановлений Chromium замість завантаження нового.
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  webServer: remote
    ? undefined
    : {
        command: 'node node_modules/vite/bin/vite.js preview --port 4180 --strictPort --bypass-lock',
        env: { BASE_PATH: '/taskboard/' },
        url: 'http://localhost:4180/taskboard/',
        reuseExistingServer: false,
      },
});
