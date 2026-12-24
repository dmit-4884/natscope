import { test, expect, flip } from './fixtures'
import { createKVBucket, deleteKVBucket, resetSettings, snapshotSettings, restoreSettings, updateBehavior } from './api'

const PREFERENCES_URL = '/settings/preferences'

// Behavior settings are a global singleton on the backend — snapshot before
// the suite runs and restore after, so a developer's live config survives.
let _settingsSnapshot: Awaited<ReturnType<typeof snapshotSettings>>
test.beforeAll(async () => {
  _settingsSnapshot = await snapshotSettings()
  await resetSettings()
})
test.afterAll(async () => {
  await restoreSettings(_settingsSnapshot)
})

test.describe('Behavior settings — confirm toggles', () => {
  test('toggling a confirmation off persists across reload, siblings untouched', async ({ page, env }) => {
    void env // env seeds localStorage so the app is reachable
    await page.goto(PREFERENCES_URL)

    const confirmMessage = page.getByTestId('confirm-delete-message')
    const confirmConsumer = page.getByTestId('confirm-delete-consumer')

    // Defaults: every confirmation ON.
    await expect(confirmMessage).toBeChecked()
    await expect(confirmConsumer).toBeChecked()

    // Turn the message confirmation OFF and save.
    await flip(confirmMessage)
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await expect(page.locator('[data-sonner-toast]').getByText(/Settings saved/)).toBeVisible()

    // Reload: the toggle stays off; the sibling stays on (partial update).
    await page.reload()
    await expect(page.getByTestId('confirm-delete-message')).not.toBeChecked()
    await expect(page.getByTestId('confirm-delete-consumer')).toBeChecked()
  })

  test('"Reset all confirmations" re-enables every prompt', async ({ page, env }) => {
    void env
    // Seed a disabled state directly so the test is independent of ordering.
    await resetSettings()
    await page.goto(PREFERENCES_URL)

    // Disable two confirmations and save.
    await flip(page.getByTestId('confirm-delete-message'))
    await flip(page.getByTestId('confirm-delete-object'))
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await expect(page.locator('[data-sonner-toast]').getByText(/Settings saved/)).toBeVisible()

    // Reset all confirmations, then save.
    await page.getByTestId('reset-confirmations').click()
    await expect(page.getByTestId('confirm-delete-message')).toBeChecked()
    await expect(page.getByTestId('confirm-delete-object')).toBeChecked()
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await expect(page.getByRole('button', { name: 'Save Changes' })).toBeDisabled()

    // Persisted: all confirmations back on after reload.
    await page.reload()
    await expect(page.getByTestId('confirm-delete-consumer')).toBeChecked()
    await expect(page.getByTestId('confirm-delete-message')).toBeChecked()
    await expect(page.getByTestId('confirm-delete-kv-key')).toBeChecked()
    await expect(page.getByTestId('confirm-delete-object')).toBeChecked()
    await expect(page.getByTestId('confirm-purge-kv-history')).toBeChecked()
  })

  test('a delete asks only while its confirmation is on', async ({ page, env }) => {
    const bucket = 'E2E_CONFIRM'
    await deleteKVBucket(env.connectionId, bucket)
    await createKVBucket(env.connectionId, bucket)
    await page.goto(env.at(`/kv/${bucket}`))
    await page.getByRole('button', { name: 'New key', exact: true }).click()
    await page.getByLabel('Key Name').fill('gone')
    await page.getByRole('button', { name: 'Create Key' }).click()
    const key = page.getByRole('button', { name: 'gone', exact: true })
    const question = page.getByRole('dialog', { name: 'Delete Key' })

    await updateBehavior({ confirmDeleteKvKey: true })
    await page.reload()
    await key.click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await question.getByRole('button', { name: 'Cancel' }).click()
    await expect(key).toBeVisible()

    await updateBehavior({ confirmDeleteKvKey: false })
    await page.reload()
    await key.click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(key).toHaveCount(0)
    await expect(question).toHaveCount(0)
    await deleteKVBucket(env.connectionId, bucket)
  })
})
