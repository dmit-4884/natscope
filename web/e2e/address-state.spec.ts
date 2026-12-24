import { call, createKVBucket, deleteKVBucket, deleteStream, putKVBytes, recreateObjectBucket, recreateStream } from './api'
import { test, expect, flip } from './fixtures'

const NAME = 'E2E_ADDRESS'

test.describe('Back brings back what a page showed', () => {
  test.afterAll(async ({ _workerEnv }) => {
    await deleteKVBucket(_workerEnv.connectionId, NAME)
    await deleteStream(_workerEnv.connectionId, NAME)
  })

  test('the open key and the search of a KV bucket', async ({ page, env }) => {
    await deleteKVBucket(env.connectionId, NAME)
    await createKVBucket(env.connectionId, NAME)
    for (const key of ['orders.1', 'orders/2', 'users.1']) await putKVBytes(env.connectionId, NAME, key, [...Buffer.from(key)])
    await page.goto(env.at(`/kv/${NAME}`))
    await page.getByLabel('Search keys').fill('ORD')
    await expect(page.getByTestId('kv-key-count')).toHaveText('2 keys')
    await page.getByRole('button', { name: 'orders/2', exact: true }).click()
    await expect(page.getByLabel('Key value')).toHaveValue('orders/2')

    await page.getByRole('link', { name: 'Settings' }).click()
    await expect(page).toHaveURL(/\/settings\//)
    await page.goBack()
    if (/\/settings\//.test(page.url())) await page.goBack()
    for (let i = 0; i < 2; i++) {
      await expect(page.getByLabel('Search keys')).toHaveValue('ORD')
      await expect(page.getByTestId('kv-key-count')).toHaveText('2 keys')
      await expect(page.getByLabel('Key value')).toHaveValue('orders/2')
      await page.reload()
    }
  })

  test('the open object and the search of an object store', async ({ page, env, baseURL }) => {
    await recreateObjectBucket(env.connectionId, NAME)
    for (const name of ['a note.txt', 'b.txt']) {
      await fetch(`${baseURL}/api/objects?${new URLSearchParams({ connection: env.connectionId, bucket: NAME, name })}`, { method: 'PUT', body: name })
    }
    await page.goto(env.at(`/objects/${NAME}`))
    await page.getByLabel('Search objects...').fill('note')
    await page.getByRole('button', { name: /^a note\.txt/ }).click()
    await expect(page.locator('pre')).toHaveText('a note.txt')
    await page.getByRole('link', { name: 'Consumers' }).first().click()
    await expect(page.getByRole('heading', { name: 'Consumers', exact: true })).toBeVisible()
    await page.goBack()
    await expect(page.locator('pre')).toHaveText('a note.txt')
    await expect(page.getByLabel('Search objects...')).toHaveValue('note')
  })

  test('the filter, the problems and the order of the consumers', async ({ page, env }) => {
    const { connectionId } = env
    await recreateStream(connectionId, NAME, { subjects: ['e2e.address'] })
    for (const name of ['one', 'two']) {
      await call('natscope.nats.management.v1.ManagementService', 'CreateConsumer', { connectionId, streamName: NAME, name })
    }
    await page.goto(env.at('/consumers'))
    const filter = page.getByLabel('Filter by consumer, stream or subject')
    await filter.fill(NAME)
    await expect(page).toHaveURL(new RegExp(`q=${NAME}`))
    await page.getByRole('button', { name: /^Consumer/ }).click()
    await page.getByRole('button', { name: /^Consumer/ }).click()
    const rows = page.locator('tbody tr')
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText('two')
    await rows.first().click()
    await expect(page).toHaveURL(new RegExp(`/streams/${NAME}/consumers`))
    await page.goBack()
    await expect(filter).toHaveValue(NAME)
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText('two')

    await flip(page.getByLabel('Problems only'))
    await page.reload()
    await expect(page.getByLabel('Problems only')).toBeChecked()
  })

  test('the search of the mappings', async ({ page, env }) => {
    await page.goto(env.at('/settings/mappings'))
    const search = page.getByLabel('Search by pattern, type, or source…')
    await search.fill('e2e.proto')
    await expect(page).toHaveURL(/q=e2e\.proto/)
    await page.getByRole('link', { name: 'Templates' }).click()
    await expect(page).toHaveURL(/templates/)
    await page.goBack()
    await expect(search).toHaveValue('e2e.proto')
  })
})
