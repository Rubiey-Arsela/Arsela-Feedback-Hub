import { defineConfig, devices } from '@playwright/test';

// Only Chromium is installed in dev containers: the phone projects emulate iPhone and Android viewports,
// touch and user agents in Chromium. Check real Safari on an iPhone before release.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:8790', trace: 'off' },
  projects: [
    { name: 'laptop', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 860 } } },
    { name: 'iphone', use: { ...devices['iPhone 13'], browserName: 'chromium', deviceScaleFactor: 1 } },
    { name: 'android', use: { ...devices['Pixel 7'], deviceScaleFactor: 1 } },
  ],
  webServer: {
    command: 'bash scripts/e2e-server.sh',
    url: 'http://127.0.0.1:8790/api/config',
    timeout: 180_000,
    reuseExistingServer: false,
  },
});
