import { defineConfig, devices } from '@playwright/test';

// Only Chromium is installed in CI/dev containers: phone projects emulate iPhone and Android
// viewports, touch and user agents in Chromium. Real Safari on iPhone is verified in the pilot (SOW AC7).
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:8787', trace: 'off' },
  projects: [
    { name: 'iphone', use: { ...devices['iPhone 13'], browserName: 'chromium', deviceScaleFactor: 1 } },
    { name: 'android', use: { ...devices['Pixel 7'], deviceScaleFactor: 1 } },
    { name: 'laptop', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 860 } } },
  ],
  webServer: {
    command: 'bash scripts/e2e-server.sh',
    url: 'http://localhost:8787/auth/config',
    timeout: 180_000,
    reuseExistingServer: false,
  },
});
