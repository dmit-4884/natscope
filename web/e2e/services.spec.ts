import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { startMicroService, type MicroEndpointSpec } from './microService'

const ENDPOINTS = (base: string): MicroEndpointSpec[] => [
  { name: 'create', subject: `${base}.create`, answer: (data) => ({ data: JSON.stringify({ created: true, echo: data }) }) },
  { name: 'status', subject: `${base}.status.*`, answer: (_data, subject) => ({ data: JSON.stringify({ subject }) }) },
  { name: 'charge', subject: `${base}.charge`, answer: () => ({ data: '', error: { code: '402', message: 'card declined' } }) },
]

function detail(page: Page) {
  return page.getByTestId('service-detail')
}

test.describe('services', () => {
  test('the page answers with the services it found or explains why there are none', async ({ page, env }) => {
    await page.goto(env.at('/services'))
    await expect(page.getByRole('heading', { name: 'Services', level: 1 })).toBeVisible()

    const list = page.getByTestId('service-detail')
    const empty = page.getByText('No services found')
    await expect(list.or(empty)).toBeVisible()
    await expect(page.getByTestId('services-updated')).toBeVisible()
  })

  test('refresh asks the services again', async ({ page, env }) => {
    await page.goto(env.at('/services'))
    await expect(page.getByTestId('services-updated')).toBeVisible()

    const request = page.waitForRequest((r) => r.url().includes('/ListServices'))
    await page.getByRole('button', { name: 'Refresh' }).last().click()
    await request
  })

  test('the sidebar leads to both pages', async ({ page, env }) => {
    await page.goto(env.at('/request'))
    await page.getByRole('link', { name: 'Services' }).click()
    await expect(page).toHaveURL(/\/services$/)
    await page.getByRole('link', { name: 'Subscribe' }).click()
    await expect(page).toHaveURL(/\/subscribe$/)
  })

  test('Call opens a request to the endpoint and its reply arrives', async ({ page, env }) => {
    const name = `e2e-orders-${Date.now()}`
    const service = await startMicroService(env.connectionUrl, { name, description: 'Creates orders', endpoints: ENDPOINTS(name) })
    try {
      await page.goto(env.at(`/services/${name}`))
      await expect(detail(page)).toContainText('Creates orders')
      await page.getByRole('button', { name: 'Call create' }).click()

      await expect(page.getByLabel('Subject')).toHaveValue(`${name}.create`)
      await page.getByRole('button', { name: 'Send Request' }).click()
      await expect(page.getByTestId('reply-success')).toContainText('created')
    } finally {
      service.stop()
    }
  })

  test('a typed payload survives another Call of the same endpoint', async ({ page, env }) => {
    const name = `e2e-keep-${Date.now()}`
    const service = await startMicroService(env.connectionUrl, { name, endpoints: ENDPOINTS(name) })
    try {
      await page.goto(env.at(`/services/${name}`))
      await page.getByRole('button', { name: 'Call create' }).click()
      await page.locator('.cm-content').fill('keep me')
      await page.getByRole('link', { name: 'Services' }).click()
      await page.getByRole('link', { name: new RegExp(`^${name}`) }).click()
      await page.getByRole('button', { name: 'Call create' }).click()

      await expect(page.locator('.cm-content')).toHaveText('keep me')
    } finally {
      service.stop()
    }
  })

  test('Call on a wildcard endpoint selects the token to fill in', async ({ page, env }) => {
    const name = `e2e-wild-${Date.now()}`
    const service = await startMicroService(env.connectionUrl, { name, endpoints: ENDPOINTS(name) })
    try {
      await page.goto(env.at(`/services/${name}`))
      await page.getByRole('button', { name: 'Call status' }).click()
      await expect(page.getByTestId('request-subject-error')).toBeVisible()
      await expect(page.getByLabel('Subject')).toBeFocused()
      await page.keyboard.type('42')

      await expect(page.getByLabel('Subject')).toHaveValue(`${name}.status.42`)
      await page.getByRole('button', { name: 'Send Request' }).click()
      await expect(page.getByTestId('reply-success')).toContainText(`${name}.status.42`)
    } finally {
      service.stop()
    }
  })

  test('raw replies of an instance open in a dialog', async ({ page, env }) => {
    const name = `e2e-raw-${Date.now()}`
    const service = await startMicroService(env.connectionUrl, { name, endpoints: ENDPOINTS(name) })
    try {
      await page.goto(env.at(`/services/${name}`))
      await page.getByRole('button', { name: /^Show the raw replies/ }).click()
      const dialog = page.getByRole('dialog', { name: new RegExp(name) })
      await expect(dialog).toContainText('io.nats.micro.v1.info_response')
      await dialog.getByRole('tab', { name: '$SRV.STATS' }).click()
      await expect(dialog).toContainText('io.nats.micro.v1.stats_response')
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
    } finally {
      service.stop()
    }
  })
})
