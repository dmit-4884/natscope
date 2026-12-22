import { ConnectError, call } from './api'
import { test, expect, downloadedText } from './fixtures'

const MANAGEMENT = 'natscope.nats.management.v1.ManagementService'
const BUCKET = 'E2E_OBJECTS'

test.describe('object store', () => {
  test.beforeEach(async ({ env }) => {
    const { connectionId } = env
    await call(MANAGEMENT, 'DeleteObjectBucket', { connectionId, bucket: BUCKET }).catch((e) => {
      if (!(e instanceof ConnectError && /not found/i.test(e.message))) throw e
    })
    await call(MANAGEMENT, 'CreateObjectBucket', { connectionId, config: { bucket: BUCKET } })
  })

  test('an upload over a stored object asks first and keeps it on cancel', async ({ page, env: _env }) => {
    const upload = (text: string) =>
      page.locator('input[type="file"]').setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from(text) })
    const stored = async () => {
      const download = page.waitForEvent('download')
      await page.getByRole('link', { name: 'Download' }).click()
      return downloadedText(await download)
    }

    await page.goto(`/objects/${BUCKET}`)
    await upload('first')
    await page.getByRole('button', { name: /note\.txt/ }).first().click()

    await upload('second')
    const question = page.getByRole('dialog', { name: 'Replace Object' })
    await question.getByRole('button', { name: 'Cancel' }).click()
    expect(await stored()).toBe('first')

    await upload('much longer')
    await question.getByRole('button', { name: 'Replace Object' }).click()
    await expect(question).toBeHidden()
    await expect(page.getByText(/^11 B \| 1 chunk/)).toBeVisible()
    await expect(page.locator('pre')).toHaveText('much longer')
    expect(await stored()).toBe('much longer')
  })

  test('a sealed store takes no more uploads or deletes', async ({ page, env: _env }) => {
    await page.goto(`/objects/${BUCKET}`)
    await page.locator('input[type="file"]').setInputFiles({ name: 'kept.txt', mimeType: 'text/plain', buffer: Buffer.from('kept') })
    await expect(page.getByText('kept.txt').first()).toBeVisible()

    await page.getByRole('button', { name: 'Bucket actions' }).click()
    await page.getByRole('menuitem', { name: /seal/i }).click()
    const question = page.getByRole('dialog', { name: 'Seal Object Store' })
    await question.getByRole('textbox').fill(BUCKET)
    await question.getByRole('button', { name: 'Seal Object Store' }).click()

    await expect(page.getByText('Sealed', { exact: true })).toBeVisible()
    await expect(page.locator('input[type="file"]')).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Delete object kept.txt' })).toHaveCount(0)
  })
})
