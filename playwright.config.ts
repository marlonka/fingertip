import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env['E2E_PORT'] ?? '3100');
const baseURL = `http://127.0.0.1:${String(port)}`;

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: Boolean(process.env['CI']),
  retries: process.env['CI'] ? 1 : 0,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'mobile-chromium',
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 390, height: 844 },
      },
    },
  ],
  webServer: {
    command: 'node apps/server/dist/index.js',
    url: `${baseURL}/healthz`,
    reuseExistingServer: !process.env['CI'],
    timeout: 30_000,
    env: {
      NODE_ENV: 'test',
      PORT: String(port),
      APP_ORIGIN: baseURL,
      DB_PATH: ':memory:',
    },
  },
});
