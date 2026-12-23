import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

// Uses an installed Chrome when present (no browser download needed); otherwise Playwright's own build.
const chromePath = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const launchOptions = existsSync(chromePath) ? { executablePath: chromePath } : {};
const port = 4173;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${port}`, trace: 'retain-on-failure', launchOptions },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `npx vite preview --mode emulator --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
