import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { startMicroService } from './microService'

async function openRequest(page: Page) {
  await page.goto('/request')
  await expect(page.getByRole('heading', { name: 'Request / Reply' })).toBeVisible()
}

async function send(page: Page, subject: string) {
  await page.getByLabel('Subject').fill(subject)
  await page.getByRole('button', { name: 'Send Request' }).click()
}

function reply(page: Page) {
  return page.getByRole('region', { name: 'Reply' })
}

test.describe('request / reply', () => {
  test('the server answers a JetStream API request', async ({ page, env: _env }) => {
    await openRequest(page)
    await send(page, '$JS.API.INFO')

    await expect(reply(page).getByTestId('reply-success')).toBeVisible()
    await expect(reply(page).getByText('Received')).toBeVisible()
    await expect(reply(page)).toContainText('account_info_response')
  })

  test('a subject nobody listens on fails fast with no responders', async ({ page, env: _env }) => {
    await openRequest(page)
    await send(page, `e2e.request.nobody.${Date.now()}`)

    await expect(reply(page).getByTestId('reply-no-responders')).toBeVisible()
  })

  test('a wildcard subject cannot be sent', async ({ page, env: _env }) => {
    await openRequest(page)
    await page.getByLabel('Subject').fill('e2e.request.*')

    await expect(page.getByTestId('request-subject-error')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Send Request' })).toBeDisabled()
  })

  test('the draft survives a reload', async ({ page, env: _env }) => {
    await openRequest(page)
    await page.getByLabel('Subject').fill('e2e.request.draft')
    await page.getByLabel('Timeout').selectOption('2000')

    await page.reload()
    await expect(page.getByLabel('Subject')).toHaveValue('e2e.request.draft')
    await expect(page.getByLabel('Timeout')).toHaveValue('2000')
  })

  test('a slow request can be canceled and the form sends again', async ({ page, env }) => {
    const base = `e2e-slow-${Date.now()}`
    const service = await startMicroService(env.connectionUrl, { name: base, endpoints: [{ name: 'never', subject: `${base}.never`, answer: () => null }] })
    try {
      await openRequest(page)
      await page.getByLabel('Timeout').selectOption('60000')
      await send(page, `${base}.never`)
      await expect(reply(page).getByTestId('reply-pending')).toBeVisible()
      await page.getByRole('button', { name: 'Cancel' }).click()

      await expect(reply(page).getByTestId('reply-canceled')).toBeVisible()
      await send(page, '$JS.API.INFO')
      await expect(reply(page).getByTestId('reply-success')).toBeVisible()
    } finally {
      service.stop()
    }
  })

  test('history brings back an earlier reply and its request', async ({ page, env }) => {
    const base = `e2e-hist-${Date.now()}`
    const service = await startMicroService(env.connectionUrl, {
      name: base,
      endpoints: [
        { name: 'ok', subject: `${base}.ok`, answer: () => ({ data: '{"answer":"first"}' }) },
        { name: 'bad', subject: `${base}.bad`, answer: () => ({ data: '', error: { code: '409', message: 'already shipped' } }) },
      ],
    })
    try {
      await openRequest(page)
      await send(page, `${base}.ok`)
      await expect(reply(page)).toContainText('first')
      await send(page, `${base}.bad`)
      await expect(reply(page).getByTestId('reply-service-error')).toContainText('Service error 409')

      await reply(page).getByRole('button', { name: 'History · 2' }).click()
      await reply(page).getByRole('list', { name: 'Sent requests' }).getByRole('button', { name: new RegExp(`^${base}\\.ok`) }).click()
      await expect(reply(page)).toContainText('first')
      await expect(reply(page).getByTestId('reply-from-history')).toBeVisible()

      await reply(page).getByRole('button', { name: `Use the request to ${base}.ok again` }).click()
      await expect(page.getByLabel('Subject')).toHaveValue(`${base}.ok`)
    } finally {
      service.stop()
    }
  })

  test('the request copies as a nats CLI command', async ({ page, context, env: _env }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await openRequest(page)
    await page.getByLabel('Subject').fill('svc.echo')
    await page.locator('.cm-content').fill("it's fine")
    await page.getByRole('button', { name: 'Copy as nats CLI' }).click()

    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`nats request 'svc.echo' 'it'\\''s fine' --timeout=5000ms`)
  })

  test('the chosen encoding survives a visit to another page', async ({ page, env: _env }) => {
    await openRequest(page)
    await page.getByLabel('Subject').fill('e2e.proto.enc')
    await expect(page.getByTestId('encoding-auto-chip')).toBeVisible()
    await page.getByRole('button', { name: 'JSON', exact: true }).click()
    await page.getByRole('link', { name: 'Services' }).click()
    await page.getByRole('link', { name: 'Request / Reply' }).click()

    await expect(page.getByLabel('Subject')).toHaveValue('e2e.proto.enc')
    await expect(page.getByTestId('encoding-auto-chip')).toBeHidden()
  })
})
