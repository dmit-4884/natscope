import type { Page } from '@playwright/test'
import { call, createPushConsumer, deleteConnectionsByPrefix, deleteStream, publishCore, publishRaw, recreateStream } from './api'
import { pageOf, test, expect, PLAIN_SUBJECT, PROTO_PATTERN, STREAM, publishUrl } from './fixtures'
import { startMicroService } from './microService'

const LONG_NAME_PREFIX = 'e2e-production-with-a-long-name'
const WITH_CONSUMER = 'E2E_NARROW'
const PHONE = { width: 375, height: 667 }

const SCREENS = [
  { name: 'small phone', width: 320, height: 568 },
  { name: 'phone', ...PHONE },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'short laptop', width: 1280, height: 600 },
]

const PAGES = [
  '/streams',
  '/streams/new',
  `/streams/${STREAM}/messages`,
  `/streams/${STREAM}/config`,
  `/streams/${STREAM}/consumers`,
  `/streams/${STREAM}/relations`,
  `/streams/${STREAM}/publish`,
  '/kv',
  '/kv/new',
  '/objects',
  '/objects/new',
  '/consumers',
  '/request',
  '/subscribe',
  '/services',
  '/settings/connections',
  '/settings/connections/new',
  '/settings/proto',
  '/settings/proto/new',
  '/settings/mappings',
  '/settings/templates',
  '/settings/preferences',
  '/settings/workspace',
]

/** Controls cut off by the screen edge or a clipping parent that nothing can scroll into view. */
async function unreachableControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const screenWidth = document.documentElement.clientWidth
    const found: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('button, a[href], input:not([type=hidden]), select, textarea')) {
      const box = el.getBoundingClientRect()
      if (box.width === 0 || el.closest('[aria-hidden=true]') || el.classList.contains('skip-link')) continue
      let left = 0
      let right = screenWidth
      let scrollable = false
      for (let p = el.parentElement; p; p = p.parentElement) {
        const overflow = getComputedStyle(p).overflowX
        if (overflow === 'visible') continue
        if (/auto|scroll/.test(overflow) && p.scrollWidth > p.clientWidth + 1) scrollable = true
        const clip = p.getBoundingClientRect()
        left = Math.max(left, clip.left)
        right = Math.min(right, clip.right)
      }
      if (!scrollable && (box.right > right + 2 || box.left < left - 2)) {
        found.push((el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim().slice(0, 40))
      }
    }
    if (document.documentElement.scrollWidth > screenWidth) found.push(`the page scrolls sideways to ${document.documentElement.scrollWidth}px`)
    return found
  })
}

test.describe('small screens', () => {
  for (const { name, width, height } of SCREENS) {
    test(`every control stays reachable on a ${name}`, async ({ page, env }) => {
      test.setTimeout(90_000)
      await page.setViewportSize({ width, height })
      for (const path of PAGES) {
        await page.goto(path.startsWith('/settings') ? path : env.at(path))
        await expect(page.getByRole('banner')).toBeVisible()
        await expect.poll(() => unreachableControls(page), { message: `${path} at ${width}x${height}` }).toEqual([])
      }
    })
  }

  for (const width of [320, 768, 1024]) {
    test(`a long connection name leaves the header usable at ${width}px`, async ({ browser, baseURL, env }) => {
      const name = `${LONG_NAME_PREFIX}-eu-west-1-primary-cluster-${width}`
      const created = await call<{ connection: { id: string } }>('natscope.nats.connections.v1.ConnectionsService', 'CreateConnection', {
        name,
        urls: [env.connectionUrl],
      })
      const context = await browser.newContext({ baseURL, viewport: { width, height: 700 } })
      try {
        const page = await context.newPage()
        await page.goto(pageOf(created.connection.id, '/services'))

        await expect(page.getByText(name)).toBeVisible()
        await expect(page.getByRole('link', { name: 'Settings' })).toBeInViewport({ ratio: 1 })
        expect(await unreachableControls(page)).toEqual([])
      } finally {
        await context.close()
        await deleteConnectionsByPrefix(LONG_NAME_PREFIX)
      }
    })
  }

  test.describe('on a phone', () => {
    test.use({ viewport: PHONE, hasTouch: true })

    test('the menu opens over the page and leads to another one', async ({ page, env }) => {
      await page.goto(env.at('/services'))
      await page.getByRole('button', { name: 'Show sidebar' }).tap()
      const menu = page.getByRole('dialog', { name: 'Navigation' })
      await menu.getByRole('link', { name: 'Request / Reply' }).tap()

      await expect(page).toHaveURL(/\/request$/)
      await expect(menu).toBeHidden()
    })

    test('a service opens from the list, is called, and the reply comes into view', async ({ page, env }) => {
      const name = `e2e-phone-${Date.now()}`
      const service = await startMicroService(env.connectionUrl, {
        name,
        endpoints: [{ name: 'ping', subject: `${name}.ping`, answer: () => ({ data: '{"pong":true}' }) }],
      })
      try {
        await page.goto(env.at('/services'))
        await page.getByRole('link', { name: new RegExp(`^${name}`) }).tap()
        await expect(page.getByTestId('service-detail')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Call ping' })).toBeInViewport({ ratio: 1 })
        await page.getByRole('button', { name: 'Call ping' }).tap()

        await expect(page.getByRole('button', { name: 'Send Request' })).toBeInViewport({ ratio: 1 })
        await page.getByRole('button', { name: 'Send Request' }).tap()
        await expect(page.getByText('Received', { exact: true })).toBeInViewport()

        await page.goBack()
        await page.getByRole('link', { name: 'All services' }).tap()
        await expect(page.getByRole('navigation', { name: 'Services' })).toBeVisible()
      } finally {
        service.stop()
      }
    })

    test('an entry of the publish history opens in the form', async ({ page, env }) => {
      const text = `again-${Date.now()}`
      await publishRaw(env.connectionId, PLAIN_SUBJECT, PLAIN_SUBJECT, text)
      await page.goto(env.at(publishUrl))
      await page.getByRole('tab', { name: 'History' }).tap()
      await page.getByRole('complementary').getByRole('button', { name: PLAIN_SUBJECT }).first().tap()
      await page.getByTestId('history-load-into-form').tap()
      await expect(page.locator('.cm-content')).toBeVisible()
      await expect(page.locator('.cm-content')).toHaveText(text)
    })

    test('a received message opens over the feed and closes back to it', async ({ page, env }) => {
      const base = `e2e.phone.${Date.now()}`
      await page.goto(env.at('/subscribe'))
      await page.getByLabel('Subjects').fill(`${base}.>`)
      await page.getByRole('button', { name: 'Subscribe', exact: true }).tap()
      await expect(page.getByTestId('subscribe-status')).toHaveText('Live')
      await publishCore(env.connectionId, `${base}.orders`, '{"n":1}')

      const feed = page.getByRole('grid', { name: 'Received messages' })
      await feed.getByText(`${base}.orders`).tap()
      const details = page.getByRole('complementary', { name: 'Details panel' })
      await expect(details).toContainText('Object (1 key)')
      expect((await details.boundingBox())!.width).toBe(PHONE.width)

      await details.getByRole('button', { name: 'Close details' }).tap()
      await expect(details).toBeHidden()
      await expect(feed.getByText(`${base}.orders`)).toBeVisible()
    })
  })

  test('the way out of the settings stays beside the tabs', async ({ page }) => {
    await page.setViewportSize(PHONE)
    await page.goto('/settings/workspace')
    await expect(page.getByRole('link', { name: 'Workspace' })).toBeInViewport({ ratio: 0.9 })
    await expect(page.getByRole('button', { name: 'Close settings' })).toBeInViewport({ ratio: 1 })
  })

  test('a table gives up columns, never the actions of its rows', async ({ page, env }) => {
    void env
    for (const width of [360, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/settings/mappings')
      const row = page.getByRole('row').filter({ hasText: PROTO_PATTERN })
      await expect(row.getByRole('button', { name: /^Edit mapping/ })).toBeInViewport({ ratio: 1 })
      await expect(row.getByRole('button', { name: /^Delete mapping/ })).toBeInViewport({ ratio: 1 })
      await expect(page.getByRole('columnheader', { name: 'Health' })).toBeVisible({ visible: width > 600 })
    }
  })

  test('the consumers fit the screen, the status with them', async ({ page, env }) => {
    await recreateStream(env.connectionId, WITH_CONSUMER, { subjects: ['e2e.narrow.>'] })
    await createPushConsumer(env.connectionId, WITH_CONSUMER, 'a-consumer-with-quite-a-long-name-for-a-phone', 'e2e.narrow.a', 'e2e.deliver.nobody')
    for (const width of [360, 768, 1024]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(env.at('/consumers'))
      await expect(page.getByRole('columnheader', { name: 'Status' })).toBeInViewport({ ratio: 1 })
      const overflow = await page.getByRole('table').evaluate((table) => table.scrollWidth - table.parentElement!.clientWidth)
      expect(overflow, `at ${width} pixels`).toBeLessThanOrEqual(0)
      const name = await page.getByRole('columnheader', { name: 'Consumer', exact: true }).boundingBox()
      expect(name!.width, `at ${width} pixels`).toBeGreaterThan(130)
    }
    await deleteStream(env.connectionId, WITH_CONSUMER)
  })
})
