import { defineConfig, devices } from '@playwright/test'

/**
 * E2E tests run against the Vite dev server (:5173) proxying gRPC-web calls
 * to the local natscope backend (:4280), which must be running and connected
 * to a local NATS server (nats://localhost:4222, saved connection "local").
 *
 * Workers = 1: tests share the backend (publish history, templates store)
 * and the browser's localStorage-backed draft store.
 */
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 5173)
const WEB_URL = `http://localhost:${WEB_PORT}`

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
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
  webServer: {
    command: `npm run dev -- --port ${WEB_PORT} --strictPort`,
    url: WEB_URL,
    reuseExistingServer: true,
    timeout: 60_000,
  },
})
