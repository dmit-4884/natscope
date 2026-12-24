import type { Page } from '@playwright/test'
import { call, deleteConnectionsByPrefix, deleteStream, deleteTemplatesByPrefix, recreateStream, streamMessageCount } from './api'
import { test, expect, pageOf } from './fixtures'

const STREAM = 'E2E_NO_ANSWER'
const RPC = '**/natscope.*/**'

const problem = (page: Page) => page.getByTestId('connection-problem')

/** What the pages say and do when natscope, or the way to it, does not answer. */
test.describe('without an answer', () => {
  test.beforeEach(async ({ env }) => {
    await recreateStream(env.connectionId, STREAM, { subjects: ['e2e.noanswer'] })
  })
  test.afterEach(async ({ env }) => {
    await deleteStream(env.connectionId, STREAM)
    await deleteTemplatesByPrefix('e2e-lost')
    await deleteConnectionsByPrefix('e2e-dead')
  })

  test('a delete without a network fails at once and does not run later', async ({ page, env, context }) => {
    await page.goto(env.at(`/streams/${STREAM}/config`))
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByPlaceholder(STREAM).fill(STREAM)
    await context.setOffline(true)
    await page.getByRole('button', { name: 'Delete stream', exact: true }).click()
    await expect(page.locator('[data-sonner-toast]').getByText(/delete stream/).first()).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()

    await context.setOffline(false)
    await expect(problem(page)).toHaveCount(0, { timeout: 10_000 })
    expect(await streamMessageCount(env.connectionId, STREAM)).toBe(0)
  })

  test('the pages name natscope, offer a retry and load by themselves once it is back', async ({ page, env }) => {
    await page.goto(env.at('/subscribe'))
    await expect(page.getByRole('link', { name: STREAM })).toBeVisible()
    await page.route(RPC, (route) => route.abort('connectionrefused'))
    await page.getByRole('button', { name: 'Refresh', exact: true }).click()
    await page.getByRole('link', { name: STREAM }).click()

    await expect(problem(page)).toContainText('Natscope does not answer. Check that it is running')
    await expect(page.getByRole('button', { name: /^Natscope does not answer/ })).toBeVisible()
    await expect(page.locator('#main-content').getByRole('button', { name: 'Retry' }).first()).toBeVisible()
    await expect(page.locator('#main-content').getByText('0 messages')).toHaveCount(0)

    await page.unroute(RPC)
    await expect(problem(page)).toHaveCount(0, { timeout: 10_000 })
    await expect(page.locator('#main-content').getByText('0 messages').first()).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0)
  })

  test('an error of a proxy is not blamed on NATS', async ({ page, env }) => {
    await page.route(RPC, (route) => route.fulfill({ status: 502, contentType: 'text/html', body: '<html>Bad gateway</html>' }))
    await page.goto(env.at('/streams'))

    await expect(problem(page)).toContainText('HTTP 502 came instead of an answer of natscope, most likely from a proxy')
    await expect(page.getByText('NATS server unavailable')).toHaveCount(0)
    await expect(page.getByText('Bad gateway')).toHaveCount(0)
  })

  test('a template whose save lost its answer is saved once', async ({ page }) => {
    await page.goto('/settings/templates')
    await page.getByRole('button', { name: 'New template' }).first().click()
    await page.getByLabel('Name *').fill('e2e-lost')
    let lose = true
    await page.route('**/CreateTemplate', async (route) => {
      if (!lose) return route.continue()
      lose = false
      await route.fetch()
      await route.abort()
    })
    await page.getByRole('button', { name: 'Save template' }).click()

    await expect(page.getByRole('dialog')).toHaveCount(0)
    const { templates } = await call<{ templates: { name: string }[] }>('natscope.templates.v1.TemplatesService', 'ListTemplates', {})
    expect(templates.filter((t) => t.name === 'e2e-lost')).toHaveLength(1)
  })

  test('a new connection is checked before it opens, and the settings do not call a dead one connected', async ({ page }) => {
    await page.goto('/')
    const start = page.getByRole('button', { name: 'New Connection' })
    if (!(await start.isVisible({ timeout: 2_000 }).catch(() => false))) {
      await page.evaluate(() => localStorage.clear())
      await page.goto('/')
    }
    await start.click()
    await page.getByLabel('Name', { exact: true }).fill('e2e-dead')
    await page.getByLabel('Server URL 1').fill('127.0.0.1:4')
    await page.getByLabel('Server URL 1').press('Enter')
    await expect(page.getByRole('alert')).toContainText('connection refused')

    await page.getByRole('button', { name: 'Save and open it anyway' }).click()
    await expect(problem(page)).toContainText('Cannot connect to NATS at 127.0.0.1:4: connection refused')
    await expect(page.getByRole('button', { name: /^Not connected/ })).toBeVisible()

    const [, deadId] = /\/c\/([^/]+)/.exec(page.url())!
    await page.goto(pageOf(deadId, '/settings/connections'))
    const card = page.locator('.group').filter({ hasText: 'e2e-dead' })
    await expect(card.getByText('Not connected')).toBeVisible()
    await expect(card.getByText('Connected', { exact: true })).toHaveCount(0)
  })
})
