import type { Page } from '@playwright/test'
import { call, createKVBucket, deleteKVBucket, getKVBytes, putKVBytes, publishCore, recreateStream, deleteStream } from './api'
import { test, expect } from './fixtures'

const MANAGEMENT = 'natscope.nats.management.v1.ManagementService'
const BUCKET = 'E2E_FOREIGN'
const STREAM = 'E2E_FOREIGN_STREAM'

const bytes = (text: string) => [...Buffer.from(text)]
const confirm = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Confirm Changes' }).click()

/** What somebody else changes while a form or a question is open must survive. */
test.describe('changes of others', () => {
  test.beforeEach(async ({ env }) => {
    await deleteKVBucket(env.connectionId, BUCKET)
    await createKVBucket(env.connectionId, BUCKET)
  })
  test.afterEach(async ({ env }) => {
    await deleteKVBucket(env.connectionId, BUCKET)
    await deleteStream(env.connectionId, STREAM)
  })

  test('an edited bucket keeps the settings somebody changed meanwhile', async ({ page, env }) => {
    const update = (change: object) => call(MANAGEMENT, 'UpdateKVBucket', { connectionId: env.connectionId, bucket: BUCKET, ...change })
    await update({ ttl: '20s' })
    await page.goto(env.at(`/kv/${BUCKET}/edit`))
    await page.getByLabel('Description', { exact: true }).fill('mine')
    await update({ ttl: '0s', history: 20 })

    await page.getByRole('button', { name: 'Save changes' }).click()
    await confirm(page)
    await expect(page.getByTestId('edit-notice')).toContainText('changed outside this form: History (revisions per key), TTL')
    await expect(page.getByText(/Nothing was saved: somebody changed the KV bucket/)).toBeVisible()

    await page.getByRole('button', { name: 'Save changes' }).click()
    await confirm(page)
    await expect(page).toHaveURL(new RegExp(`/kv/${BUCKET}$`))
    const { bucket } = await call<{ bucket: object }>(MANAGEMENT, 'GetKVBucket', { connectionId: env.connectionId, bucket: BUCKET })
    expect(bucket).toMatchObject({ description: 'mine', history: 20 })
    expect(bucket).not.toHaveProperty('ttl')
  })

  test('a key is not deleted with a value nobody has seen', async ({ page, env }) => {
    await putKVBytes(env.connectionId, BUCKET, 'k', bytes('seen'))
    await page.goto(env.at(`/kv/${BUCKET}`))
    await page.getByRole('button', { name: 'k', exact: true }).click()
    await expect(page.getByLabel('Key value')).toHaveValue('seen')
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(page.getByTestId('kv-lost-value')).toContainText('seen')
    await putKVBytes(env.connectionId, BUCKET, 'k', bytes('foreign'))

    const remove = page.getByRole('dialog').getByRole('button', { name: 'Delete Key' })
    await remove.click()
    await expect(page.getByTestId('kv-lost-value')).toContainText(/Nothing was removed.*foreign/)
    expect(await getKVBytes(env.connectionId, BUCKET, 'k')).toEqual(bytes('foreign'))

    await remove.click()
    await expect(page.getByText('No keys in this bucket')).toBeVisible()
  })

  test('a key with a name NATS clients refuse can be read and deleted', async ({ page, env }) => {
    await publishCore(env.connectionId, `$KV.${BUCKET}.ключ`, 'значение')
    await page.goto(env.at(`/kv/${BUCKET}`))
    await page.getByRole('button', { name: 'ключ', exact: true }).click()
    await expect(page.getByLabel('Key value')).toHaveValue('значение')
    await expect(page.getByTestId('kv-read-only')).toBeVisible()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete Key' }).click()
    await expect(page.getByText('No keys in this bucket')).toBeVisible()
  })

  test('a stream and a consumer refuse an edit confirmed against an older configuration', async ({ page, env }) => {
    const { connectionId } = env
    await recreateStream(connectionId, STREAM, { subjects: ['e2e.foreign'], maxMsgs: '100' })
    await call(MANAGEMENT, 'CreateConsumer', { connectionId, streamName: STREAM, name: 'C' })

    await page.goto(env.at(`/streams/${STREAM}/config`))
    await page.getByRole('button', { name: 'Edit' }).click()
    await page.getByPlaceholder('Optional description').fill('mine')
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await call(MANAGEMENT, 'UpdateStream', { connectionId, streamName: STREAM, maxMsgs: '77' })
    await confirm(page)
    await expect(page.getByTestId('edit-notice')).toContainText('Max Messages')
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await expect(page.getByRole('dialog')).toContainText('"max_msgs": 77')
    await confirm(page)
    await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible()
    const { stream } = await call<{ stream: object }>('natscope.nats.streams.v1.StreamsService', 'GetStream', { connectionId, streamName: STREAM })
    expect(stream).toMatchObject({ config: { description: 'mine', maxMsgs: '77' } })

    await page.goto(env.at(`/streams/${STREAM}/consumers?consumer=C`))
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByLabel('Description').first().fill('mine')
    await page.getByRole('button', { name: 'Show Diff' }).click()
    await call(MANAGEMENT, 'UpdateConsumer', { connectionId, streamName: STREAM, consumerName: 'C', maxDeliver: 7 })
    await confirm(page)
    await expect(page.getByTestId('edit-notice')).toContainText('max deliver')
  })
})
