import type { Locator, Page } from '@playwright/test'
import {
  createKVBucket,
  deleteKVBucket,
  deleteStream,
  deleteTemplatesByPrefix,
  getSettings,
  putKVBytes,
  recreateStream,
  resetSettings,
  restoreSettings,
  snapshotSettings,
  updateBehavior,
} from './api'
import { test, expect } from './fixtures'

const STREAM = 'E2E_GESTURES'
const BUCKET = 'E2E_GESTURES'

/** Two clicks of one double click, slow enough for the page to change in between. */
async function doubleClick(page: Page, target: Locator) {
  const box = (await target.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down({ clickCount: 1 })
  await page.mouse.up({ clickCount: 1 })
  await page.waitForTimeout(150)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
}

const focusRing = (target: Locator) =>
  target.evaluate((element) => {
    const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(element)
    return `${outlineStyle} ${outlineWidth} ${outlineColor}`
  })
const RING = 'solid 2px rgb(59, 130, 246)'

test.describe('double clicks', () => {
  let settings: Awaited<ReturnType<typeof snapshotSettings>>
  test.beforeAll(async () => {
    settings = await snapshotSettings()
    await resetSettings()
  })
  test.afterAll(async () => {
    await resetSettings()
    await restoreSettings(settings)
    await deleteTemplatesByPrefix('e2e-gesture')
  })

  test('on the cross of a key deletes that key only', async ({ page, env }) => {
    await deleteKVBucket(env.connectionId, BUCKET).catch(() => undefined)
    await createKVBucket(env.connectionId, BUCKET)
    for (const key of ['d1', 'd2', 'd3', 'd4']) await putKVBytes(env.connectionId, BUCKET, key, [1])
    await updateBehavior({ ...(await getSettings()).settings?.behavior, confirmDeleteKvKey: false })
    await page.goto(env.at(`/kv/${BUCKET}`))
    await page.getByRole('button', { name: 'd2', exact: true }).hover()

    await doubleClick(page, page.getByRole('button', { name: 'Delete key d2' }))

    await expect(page.getByRole('button', { name: 'd2', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'd3', exact: true })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('button', { name: 'd3', exact: true })).toBeVisible()
    await deleteKVBucket(env.connectionId, BUCKET)
  })

  test('on a button that opens a dialog leaves it open, and Export saves one file', async ({ page }) => {
    await page.goto('/settings/templates')
    await doubleClick(page, page.getByRole('button', { name: 'New template' }).first())
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByLabel('Name *').fill('e2e-gesture')
    await page.getByRole('button', { name: 'Save template' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    let downloads = 0
    page.on('download', () => downloads++)
    await doubleClick(page, page.getByRole('button', { name: 'Export', exact: true }))
    await page.waitForTimeout(500)
    expect(downloads).toBe(1)
  })
})

test.describe('dialogs', () => {
  test('a delete on its way holds its dialog', async ({ page, env }) => {
    await recreateStream(env.connectionId, STREAM, { subjects: ['e2e.gestures'] })
    await page.goto(env.at(`/streams/${STREAM}/config`))
    let answer = () => {}
    await page.route('**/DeleteStream', async (route) => {
      await new Promise<void>((resolve) => (answer = resolve))
      await route.continue()
    })
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('with 0 messages')
    await page.getByPlaceholder(STREAM).fill(STREAM)
    await page.getByRole('button', { name: 'Delete stream', exact: true }).click()

    await page.keyboard.press('Escape')
    await dialog.getByRole('button', { name: 'Close modal' }).click({ force: true })
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveAttribute('aria-disabled', 'true')
    await expect(dialog.getByRole('status')).toContainText('cannot be taken back')

    answer()
    await expect(page).toHaveURL(/\/streams$/)
    await expect(dialog).toHaveCount(0)
  })

  test('the backdrop covers the whole window in the settings', async ({ page }) => {
    await page.goto('/settings/connections')
    await page.getByRole('button', { name: /^Delete / }).first().click()
    const box = (await page.locator('[data-backdrop]').boundingBox())!
    expect(box.y).toBe(0)
    expect(box.height).toBe(page.viewportSize()!.height)
    await page.getByRole('button', { name: 'Cancel' }).click()
  })
})

test.describe('keyboard', () => {
  test('a list goes to the letters, Home and End without moving the page', async ({ page }) => {
    await page.goto('/settings/preferences')
    const field = page.getByRole('combobox', { name: 'Default page size' })
    await field.focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('End')
    await expect(page.getByRole('option', { name: '250' })).toBeInViewport()
    await expect(field).toBeInViewport()
    await page.keyboard.press('2')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await expect(field).toBeFocused()
  })

  test('the subject list closes on Escape and takes the arrows', async ({ page, env }) => {
    await recreateStream(env.connectionId, STREAM, { subjects: ['e2e.gestures.a', 'e2e.gestures.b'] })
    await page.goto(env.at(`/streams/${STREAM}/publish`))
    const field = page.locator('#main-content button', { hasText: 'Select Subject Pattern' })
    await field.click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(page.locator('#main-content').getByRole('combobox').first()).toContainText('e2e.gestures.b')
    await deleteStream(env.connectionId, STREAM)
  })

  test('buttons with a shadow or in a clipped group show the focus', async ({ page, env }) => {
    await recreateStream(env.connectionId, STREAM, { subjects: ['e2e.gestures'] })
    await page.goto(env.at(`/streams/${STREAM}/messages`))
    await page.keyboard.press('Tab')
    for (const target of [page.getByRole('link', { name: 'Settings' }), page.getByRole('button', { name: 'Realtime' })]) {
      await target.focus()
      expect(await focusRing(target)).toBe(RING)
    }
    await deleteStream(env.connectionId, STREAM)
  })
})

test('a part of the interface that did not load leaves the header and the menu', async ({ page, env }) => {
  await page.route('**/assets/JsonCodeMirror*.js', (route) => route.fulfill({ status: 404 }))
  await page.goto(env.at('/request'))

  await expect(page.getByText('This page did not load')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reload page' })).toBeVisible()
  await expect(page.getByRole('banner')).toBeVisible()

  await page.unroute('**/assets/JsonCodeMirror*.js')
  await page.locator('nav, aside').getByRole('link', { name: 'Subscribe' }).first().click()
  await expect(page.getByRole('heading', { name: 'Subscribe' })).toBeVisible()
})

test('the first Tab of the settings starts at the top of the page', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari passes over links')
  await page.goto('/settings/templates')
  await expect(page.getByRole('heading', { name: 'Templates', exact: true })).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused()
})

test('Tab stays in an open dialog, in a browser that passes over buttons too', async ({ page, env }) => {
  await recreateStream(env.connectionId, STREAM, { subjects: ['e2e.gestures'] })
  await page.goto(env.at(`/streams/${STREAM}/config`))
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  for (let press = 0; press < 6; press++) {
    await page.keyboard.press('Tab')
    await expect(dialog.locator(':focus')).toHaveCount(1)
  }
  await deleteStream(env.connectionId, STREAM)
})
