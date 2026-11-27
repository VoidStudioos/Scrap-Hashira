import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

export function findChromeExecutable(): string | undefined {
  if (process.env.HASHIRA_CHROMIUM_PATH && existsSync(process.env.HASHIRA_CHROMIUM_PATH)) {
    return process.env.HASHIRA_CHROMIUM_PATH;
  }
  if (process.env.HASHIRA_NATIVE_CHROME && existsSync(process.env.HASHIRA_NATIVE_CHROME)) {
    return process.env.HASHIRA_NATIVE_CHROME;
  }
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    (process.env.LOCALAPPDATA || '') + '\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  return candidates.find((c) => c && existsSync(c));
}

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90000,
  workers: 1,
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e.json' }]],
  webServer: {
    command: 'node tests/fixtures/server.mjs',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
  },
  use: {
    trace: 'retain-on-failure',
    actionTimeout: 10000,
    launchOptions: {
      executablePath: findChromeExecutable(),
      args: ['--no-sandbox', '--disable-gpu'],
    },
  },
});
