import { createKVBucket, deleteKVBucket, getKVBytes, putKVBytes } from './api'
import { test, expect, flip } from './fixtures'

/** Covers the KV Store: bucket create (every config field), key put/get/edit/reset/purge/delete, bucket delete. */
test.describe('KV store', () => {
  test('create bucket with full config, then CRUD a key, then delete the bucket', async ({ page, env }) => {
    void env
    const bucket = `e2e-kv-${Date.now()}`
    await page.goto(env.at('/kv/new'))

    await page.getByLabel('Bucket Name').fill(bucket)
    await page.getByLabel('Description', { exact: true }).fill('e2e kv bucket')
    await page.getByLabel('History (revisions per key)').fill('3')

    await page.getByRole('button', { name: 'Limits' }).click()
    await page.getByLabel('Max Value Size').fill('65536')
    await page.getByLabel('Max Bytes', { exact: true }).fill('1048576')
    await page.getByLabel('TTL', { exact: true }).fill('1h')

    await page.getByRole('button', { name: 'Storage Options' }).click()
    await page.getByLabel('Storage Type').selectOption({ label: 'Memory' })

    await page.getByRole('button', { name: 'Create KV Store' }).click()
    await expect(page).toHaveURL(new RegExp(`/kv/${bucket}`))

    // Create a key.
    await page.getByRole('button', { name: 'Create New Key' }).click()
    await page.getByPlaceholder('my.key.name').fill('greeting')
    await page.getByPlaceholder('Enter value (text or JSON)').fill('hello-kv-e2e')
    await page.getByRole('button', { name: 'Create Key' }).click()

    await expect(page.getByText('greeting', { exact: true })).toBeVisible({ timeout: 10_000 })
    await page.getByText('greeting', { exact: true }).click()
    await expect(page.getByRole('heading', { name: 'greeting' })).toBeVisible()

    // Edit the value, save, verify Reset restores the last-saved value.
    const valueBox = page.locator('textarea').first()
    await valueBox.fill('updated-value')
    await page.getByRole('button', { name: 'Save Value' }).click()
    await expect(page.getByText('Rev 2', { exact: false })).toBeVisible({ timeout: 10_000 })

    await valueBox.fill('unsaved-scratch')
    await page.getByRole('button', { name: 'Reset' }).click()
    await expect(valueBox).toHaveValue('updated-value')

    // Purge (all revisions), then delete the key outright.
    await page.getByRole('button', { name: 'Purge', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Purge Key' }).click()
    await expect(page.getByText('Select a key to view/edit')).toBeVisible({ timeout: 10_000 })

    // Recreate + delete to cover the Delete-key path too.
    await page.getByRole('button', { name: 'Create New Key' }).click()
    await page.getByPlaceholder('my.key.name').fill('to-delete')
    await page.getByPlaceholder('Enter value (text or JSON)').fill('bye')
    await page.getByRole('button', { name: 'Create Key' }).click()
    await expect(page.getByText('to-delete', { exact: true })).toBeVisible({ timeout: 10_000 })
    await page.getByText('to-delete', { exact: true }).click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete Key' }).click()
    // The key leaves the list and stays open with its history.
    await expect(page.getByRole('button', { name: 'to-delete', exact: true })).toHaveCount(0)
    await expect(page.getByTestId('kv-key-gone')).toBeVisible()

    // Delete the bucket (type-to-confirm).
    await page.getByRole('button', { name: 'Bucket actions' }).click()
    await page.getByRole('menuitem', { name: 'Delete bucket…' }).click()
    await page.getByPlaceholder(bucket).fill(bucket)
    await page.getByRole('button', { name: 'Delete KV Store' }).click()
    await expect(page).not.toHaveURL(new RegExp(`/kv/${bucket}$`))
  })

  test('a key with a TTL shows its expiry and leaves the live list when it ends', async ({ page, env }) => {
    const bucket = `E2E_TTL_${Date.now()}`
    await page.goto(env.at('/kv/new'))
    await page.getByPlaceholder('my-kv-bucket').fill(bucket)
    await page.getByRole('button', { name: 'Limits' }).click()
    await page.getByLabel('Key TTL marker').fill('5ms')
    await expect(page.getByTestId('create-blocked-reason')).toContainText('Fix the value of Key TTL marker first.')
    await page.getByLabel('Key TTL marker').fill('1s')
    await page.getByRole('button', { name: 'Create KV Store' }).click()
    await expect(page).toHaveURL(new RegExp(`/kv/${bucket}$`))

    await flip(page.getByLabel('Live updates'))
    await page.getByRole('button', { name: 'New key', exact: true }).click()
    await page.getByLabel('Key Name').fill('session')
    await page.getByLabel('TTL', { exact: true }).fill('3s')
    await page.getByLabel('Value', { exact: true }).fill('x')
    await page.getByRole('button', { name: 'Create Key' }).click()
    await page.getByRole('button', { name: 'session', exact: true }).click()
    await expect(page.getByTestId('kv-key-expiry')).toContainText('TTL 3s')
    await expect(page.getByRole('button', { name: 'session', exact: true })).toHaveCount(0, { timeout: 15_000 })

    await deleteKVBucket(env.connectionId, bucket)
  })

  test('text typed while a save runs stays in the editor and can be saved next', async ({ page, env }) => {
    const bucket = `E2E_DRAFT_${Date.now()}`
    await createKVBucket(env.connectionId, bucket)
    await putKVBytes(env.connectionId, bucket, 'greeting', [0x30])
    let answer = () => {}
    const mayAnswer = new Promise<void>((resolve) => (answer = resolve))
    let writes = 0
    await page.route('**/PutKVKey', async (route) => {
      if (++writes === 1) await mayAnswer
      await route.continue()
    })
    try {
      await page.goto(env.at(`/kv/${bucket}`))
      await page.getByRole('button', { name: 'greeting', exact: true }).click()
      const value = page.getByLabel('Key value')
      const save = page.getByRole('button', { name: 'Save Value' })
      await value.fill('A')
      await save.click()
      await value.fill('A, then B')
      answer()
      await expect(page.getByText('Rev 2', { exact: true })).toBeVisible()
      await expect(value).toHaveValue('A, then B')

      await save.click()
      await expect(page.getByText('Rev 3', { exact: true })).toBeVisible()
      expect(Buffer.from(await getKVBytes(env.connectionId, bucket, 'greeting')).toString()).toBe('A, then B')
    } finally {
      await deleteKVBucket(env.connectionId, bucket)
    }
  })
})
