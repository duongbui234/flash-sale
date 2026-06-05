import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
    testDir: './e2e',
    use: {
        baseURL: process.env.E2E_BASE_URL || 'http://localhost:3000',
        trace: 'on-first-retry',
    },
    projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
    webServer: process.env.CI
        ? {
              command: 'pnpm build && pnpm start',
              url: 'http://localhost:3000',
              timeout: 120_000,
              reuseExistingServer: false,
          }
        : undefined,
});
