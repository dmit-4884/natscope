import type { Page } from '@playwright/test'
import { deleteStream, getSettings, recreateStream, resetSettings, restoreSettings, snapshotSettings } from './api'
import { flip, test, expect } from './fixtures'

const [FIRST, SECOND] = ['0_E2E_TABS_A', '0_E2E_TABS_B']

const nav = (page: Page) => page.getByRole('navigation', { name: 'Streams navigation' })
const pinned = (page: Page) => nav(page).getByRole('list', { name: 'Pinned streams' })

/** The tab goes to the background and back: a headless browser shows all of its tabs. */
async function comeBack(page: Page) {
  await page.evaluate(() => {
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('visibilitychange'))
    }
  })
}

test.describe('data shared by the tabs', () => {
  test('pins of two tabs add up', async ({ page, context, env }) => {
    for (const name of [FIRST, SECOND]) await recreateStream(env.connectionId, name, { subjects: [`${name}.x`] })
    const other = await context.newPage()
    for (const tab of [page, other]) await tab.goto(env.at('/streams'))
    try {
      await nav(page).getByRole('button', { name: `Pin ${FIRST}` }).click()
      await expect(pinned(other).getByRole('link', { name: FIRST })).toBeVisible()
      await nav(other).getByRole('button', { name: `Pin ${SECOND}` }).click()
      await expect(pinned(page).getByRole('link', { name: SECOND })).toBeVisible()

      await page.reload()
      await expect(pinned(page).getByRole('link')).toHaveCount(2)
    } finally {
      for (const name of [FIRST, SECOND]) {
        await nav(page).getByRole('button', { name: `Unpin ${name}` }).click()
        await deleteStream(env.connectionId, name)
      }
    }
  })

  test('a stream made elsewhere shows up when the user comes back', async ({ page, env }) => {
    await page.goto(env.at('/streams'))
    await expect(nav(page).getByRole('link', { name: 'E2E_PUBLISH', exact: true })).toBeVisible()
    await recreateStream(env.connectionId, FIRST, { subjects: ['tabs.x'] })
    await comeBack(page)
    await expect(nav(page).getByRole('link', { name: FIRST })).toBeVisible()
    await deleteStream(env.connectionId, FIRST)
  })

  test('preferences saved in one tab reach the other and are not taken back by it', async ({ page, context, env }) => {
    const before = await snapshotSettings()
    await resetSettings()
    const other = await context.newPage()
    try {
      await other.goto(env.at('/streams'))
      for (const tab of [page, other]) await tab.goto('/settings/preferences')
      await flip(other.getByTestId('confirm-delete-object'))

      await flip(page.getByTestId('confirm-delete-message'))
      await page.getByRole('button', { name: 'Save Changes' }).click()
      await expect(other.getByTestId('confirm-delete-message')).not.toBeChecked()

      await other.getByRole('button', { name: 'Save Changes' }).click()
      await expect(other.getByRole('button', { name: 'Save Changes' })).toBeDisabled()
      expect((await getSettings()).settings?.behavior).toMatchObject({ confirmDeleteMessage: false, confirmDeleteObject: false })
    } finally {
      await restoreSettings(before)
    }
  })
})
