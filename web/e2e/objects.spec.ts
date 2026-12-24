import { writeFileSync } from 'node:fs'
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

  test('an upload over a stored object asks first and keeps it on cancel', async ({ page, env }) => {
    const upload = (text: string) =>
      page.locator('input[type="file"]').setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from(text) })
    const stored = async () => {
      const download = page.waitForEvent('download')
      await page.getByRole('link', { name: 'Download' }).click()
      return downloadedText(await download)
    }

    await page.goto(env.at(`/objects/${BUCKET}`))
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

  for (const { size, megabytes } of [
    { size: 'small', megabytes: 0.1 },
    { size: 'large', megabytes: 50 },
  ]) {
    test(`a ${size} upload asks when somebody else stores the name first`, async ({ page, env, baseURL }, info) => {
      const query = `connection=${env.connectionId}&bucket=${BUCKET}&name=race.bin`
      // The other writer finishes after the page has looked for the name and before its own upload arrives.
      let uploads = 0
      await page.route('**/api/objects?*', async (route) => {
        if (route.request().method() === 'PUT' && ++uploads === 1) {
          const other = await fetch(`${baseURL}/api/objects?${query}`, { method: 'PUT', body: 'theirs' })
          expect(other.ok).toBe(true)
        }
        await route.continue()
      })
      const path = info.outputPath('race.bin')
      writeFileSync(path, Buffer.alloc(megabytes * 1_000_000, 'm'))
      await page.goto(env.at(`/objects/${BUCKET}`))
      await page.locator('input[type="file"]').setInputFiles(path)

      const question = page.getByRole('dialog', { name: 'Replace Object' })
      await expect(question).toContainText('6 B')
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
      await question.getByRole('button', { name: 'Cancel' }).click()
      const stored = await fetch(`${baseURL}/api/objects?${query}`)
      expect(await stored.text()).toBe('theirs')
    })
  }

  test('a replaced object keeps its description, and only the version in the question goes', async ({ page, env, baseURL }) => {
    const url = `${baseURL}/api/objects?connection=${env.connectionId}&bucket=${BUCKET}&name=note.txt`
    const put = (body: string) => fetch(`${url}&description=owner`, { method: 'PUT', body })
    await put('first')
    await page.goto(env.at(`/objects/${BUCKET}`))
    await expect(page.getByText('| 1 object |')).toBeVisible()
    await page.locator('input[type="file"]').setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('mine') })
    const question = page.getByRole('dialog', { name: 'Replace Object' })
    await expect(question).toContainText('5 B')
    await put('theirs, longer')
    await question.getByRole('button', { name: 'Replace Object' }).click()
    await expect(question).toContainText(/Nothing was uploaded: somebody stored another version.*14 B/)
    await question.getByRole('button', { name: 'Replace Object' }).click()
    await expect(question).toBeHidden()
    expect(await (await fetch(url)).text()).toBe('mine')
    await page.getByRole('button', { name: /^note\.txt/ }).click()
    await expect(page.getByText('owner', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete Object' }).click()
    await expect(page.getByText('| 0 objects |')).toBeVisible()
  })

  test('a sealed store takes no more uploads or deletes', async ({ page, env }) => {
    await page.goto(env.at(`/objects/${BUCKET}`))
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
