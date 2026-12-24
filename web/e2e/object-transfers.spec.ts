import { writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { call, recreateObjectBucket } from './api'
import { test, expect, downloadedText } from './fixtures'

const BUCKET = 'E2E_TRANSFERS'

/** Lets the page send this many bytes a second. */
async function slowDown(page: Page, bytesPerSecond: number) {
  const session = await page.context().newCDPSession(page)
  await session.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: bytesPerSecond })
}

test.describe('object transfers', () => {
  let url: (name: string) => string
  let put: (name: string, body: string, more?: string) => Promise<Response>
  const text = (page: Page, name: string, content: string) =>
    page.locator('input[type="file"]').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) })
  const toasts = (page: Page) => page.locator('[data-sonner-toast]').first()

  test.beforeEach(async ({ env, baseURL }) => {
    await recreateObjectBucket(env.connectionId, BUCKET)
    url = (name) => `${baseURL}/api/objects?${new URLSearchParams({ connection: env.connectionId, bucket: BUCKET, name })}`
    put = (name, body, more = '') => fetch(url(name) + more, { method: 'PUT', body })
  })

  test('an upload shows how far it is, outlives its page and can be canceled', async ({ page, env, browserName }, info) => {
    test.skip(browserName !== 'chromium', 'only Chromium slows the network down')
    const path = info.outputPath('big.bin')
    writeFileSync(path, Buffer.alloc(12_000_000, 'm'))
    await page.goto(env.at(`/objects/${BUCKET}`))
    await slowDown(page, 2_000_000)
    await page.locator('input[type="file"]').setInputFiles(path)
    const bar = page.getByRole('progressbar', { name: 'Upload of big.bin' })
    await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow'))).toBeGreaterThan(5)
    await expect(page.getByRole('button', { name: 'Uploading…' })).toBeDisabled()

    await page.getByRole('link', { name: 'Consumers' }).first().click()
    await expect(bar).toHaveCount(0)
    const asksBeforeLeaving = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
    expect(await asksBeforeLeaving()).toBe(true)

    await page.goBack()
    await expect(bar).toBeVisible()
    await page.getByTestId('upload-status').getByRole('button', { name: 'Cancel' }).click()
    await expect(toasts(page)).toContainText('The upload of big.bin was canceled. Nothing was stored')
    await expect(page.getByText('No objects in this store')).toBeVisible()
    expect(await asksBeforeLeaving()).toBe(false)
    expect((await fetch(url('big.bin'))).status).toBe(404)

    await slowDown(page, 8_000_000)
    await page.locator('input[type="file"]').setInputFiles(path)
    await page.getByRole('link', { name: 'Consumers' }).first().click()
    await expect(toasts(page)).toContainText('"big.bin" uploaded', { timeout: 20_000 })
    await page.goBack()
    await expect(page.getByRole('button', { name: /^big\.bin/ })).toBeVisible()
  })

  test('a replacement whose answer is lost is recognized', async ({ page, env }) => {
    await put('net.bin', 'before')
    await page.route('**/api/objects?*', async (route) => {
      if (route.request().method() !== 'PUT') return route.continue()
      // The body is given anew: WebKit does not hand the one of a file to the test.
      await route.fetch({ postData: 'after the replacement' })
      await route.abort()
    })
    await page.goto(env.at(`/objects/${BUCKET}?object=net.bin`))
    await text(page, 'net.bin', 'after the replacement')
    await page.getByRole('dialog').getByRole('button', { name: 'Replace Object' }).click()
    await expect(toasts(page)).toContainText('"net.bin" uploaded. The connection broke after that')
    await expect(page.locator('pre')).toHaveText('after the replacement')
  })

  test('a download of an object that is gone or replaced says so', async ({ page, env }) => {
    await put('tmp.txt', 'temp one')
    await page.goto(env.at(`/objects/${BUCKET}?object=tmp.txt`))
    await expect(page.locator('pre')).toHaveText('temp one')
    let downloads = 0
    page.on('download', () => downloads++)

    await put('tmp.txt', 'another file altogether')
    const link = page.getByRole('link', { name: 'Download' })
    await link.click()
    await expect(toasts(page)).toContainText('was replaced after you opened it')
    await expect(page.locator('pre')).toHaveText('another file altogether')
    expect(downloads).toBe(0)
    const [download] = await Promise.all([page.waitForEvent('download'), link.click()])
    expect(await downloadedText(download)).toBe('another file altogether')

    await call('natscope.nats.management.v1.ManagementService', 'DeleteObject', { connectionId: env.connectionId, bucket: BUCKET, name: 'tmp.txt' })
    await link.click()
    await expect(page.locator('[data-sonner-toast]').getByText('tmp.txt is no longer in the store')).toBeVisible()
    await expect(page.getByText('No objects in this store')).toBeVisible()
  })

  test('the preview shows text up to its limit, and an error is no binary content', async ({ page, env }) => {
    await put('exact.txt', 'x'.repeat(100_000))
    await put('over.txt', 'x'.repeat(100_001))
    await page.goto(env.at(`/objects/${BUCKET}?object=exact.txt`))
    await expect(page.locator('pre')).toContainText('xxx')
    await page.getByRole('button', { name: /^over\.txt/ }).click()
    await expect(page.getByText(/^Too large to preview/)).toBeVisible()

    await put('race.txt', 'content')
    await page.route('**/GetObject', (route) => route.abort())
    await page.goto(env.at(`/objects/${BUCKET}?object=race.txt`))
    await expect(page.getByText('Could not read the content')).toBeVisible()
    await expect(page.getByText(/Binary content/)).toHaveCount(0)
    const retry = page.locator('#main-content').getByRole('button', { name: 'Retry' })
    await expect(retry).toBeVisible()
    await page.unroute('**/GetObject')
    // The page tries again by itself as well, and may be faster.
    await retry.click({ timeout: 1000 }).catch(() => undefined)
    await expect(page.locator('pre')).toHaveText('content')
  })

  test('a long description leaves the preview its room', async ({ page, env }) => {
    await put('noted.txt', 'content', `&description=${'long description '.repeat(300)}`)
    await page.goto(env.at(`/objects/${BUCKET}?object=noted.txt`))
    await expect(page.getByTestId('object-description')).toBeVisible()
    expect((await page.locator('pre').boundingBox())!.height).toBeGreaterThan(200)
    expect((await page.getByTestId('object-description').boundingBox())!.height).toBeLessThan(140)
  })
})
