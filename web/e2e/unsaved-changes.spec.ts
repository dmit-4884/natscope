import { createKVBucket, deleteKVBucket } from './api'
import { test, expect } from './fixtures'

const KV_BUCKET = 'E2E_UNSAVED'

test.describe('unsaved input', () => {
  test('leaving a form asks first; Keep editing keeps the text, Discard leaves', async ({ page, env }) => {
    await page.goto(env.at('/streams'))
    await page.getByRole('link', { name: 'Create stream' }).first().click()
    await page.getByPlaceholder('my-stream').fill('HALF_DONE')
    const question = page.getByRole('dialog', { name: 'Discard unsaved changes' })

    await page.goBack()
    await question.getByRole('button', { name: 'Keep editing' }).click()
    await expect(page).toHaveURL(/\/streams\/new$/)
    await expect(page.getByPlaceholder('my-stream')).toHaveValue('HALF_DONE')

    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await question.getByRole('button', { name: 'Discard' }).click()
    await expect(page).toHaveURL(/\/streams$/)
  })

  test('a form without input is left at once', async ({ page, env }) => {
    await page.goto(env.at('/kv/new'))
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(page).toHaveURL(/\/kv$/)
  })

  test('a deleted bucket takes its unsaved values along without a question', async ({ page, env }) => {
    await deleteKVBucket(env.connectionId, KV_BUCKET).catch(() => {})
    await createKVBucket(env.connectionId, KV_BUCKET)
    await page.goto(env.at(`/kv/${KV_BUCKET}`))
    await page.getByRole('button', { name: 'New key', exact: true }).first().click()
    await page.getByLabel('Key Name').fill('draft')

    await page.getByRole('button', { name: 'Bucket actions' }).click()
    await page.getByRole('menuitem', { name: /delete/i }).click()
    const question = page.getByRole('dialog', { name: 'Delete KV Store' })
    await question.getByRole('textbox').fill(KV_BUCKET)
    await question.getByRole('button', { name: 'Delete KV Store' }).click()

    await expect(page).toHaveURL(/\/kv$/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
})
