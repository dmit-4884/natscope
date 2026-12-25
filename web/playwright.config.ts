import { defineConfig, devices } from '@playwright/test'

/**
 * The suite starts its own NATS server and natscope, see e2e/globalSetup.ts. The environment may name running ones instead:
 * NATSCOPE_BACKEND_URL is the natscope the helpers call, and E2E_WEB_PORT the port of its UI on localhost when that is
 * another one, as with `npm run dev`.
 *
 * Workers = 1: tests share the backend (publish history, templates store)
 * and the browser's localStorage-backed draft store.
 */
const WEB_PORT = process.env.E2E_WEB_PORT
const WEB_URL = WEB_PORT ? `http://localhost:${WEB_PORT}` : process.env.NATSCOPE_BACKEND_URL

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/globalSetup.ts',
  timeout: 30_000,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        // The policy moves a page to another process, and Playwright then misses that the page has loaded now and then.
        launchOptions: { firefoxUserPrefs: { 'browser.tabs.remote.useCrossOriginOpenerPolicy': false } },
      },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
  ],
})
