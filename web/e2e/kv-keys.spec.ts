import type { Locator } from '@playwright/test'
import { call, createKVBucket, deleteKVBucket, getKVBytes, putKVBytes } from './api'
import { test, expect, flip, setHidden } from './fixtures'

const BUCKET = 'E2E_KEYS'
const MANAGEMENT = 'natscope.nats.management.v1.ManagementService'
const bytes = (text: string) => [...Buffer.from(text)]

const putCaret = (field: Locator, place: 'start' | 'end') =>
  field.evaluate((el: HTMLTextAreaElement, at) => {
    el.focus()
    const index = at === 'start' ? 0 : el.value.length
    el.setSelectionRange(index, index)
  }, place)

test.describe('keys of a bucket', () => {
  test.beforeEach(async ({ env }) => {
    await deleteKVBucket(env.connectionId, BUCKET)
    await createKVBucket(env.connectionId, BUCKET)
  })
  test.afterAll(async ({ _workerEnv }) => {
    await deleteKVBucket(_workerEnv.connectionId, BUCKET)
  })

  test('stand by name, and a saved one stays where it is', async ({ page, env }) => {
    for (const key of ['limits.monthly', 'alpha', 'limits.daily', 'beta']) await putKVBytes(env.connectionId, BUCKET, key, bytes('v'))
    await page.goto(env.at(`/kv/${BUCKET}`))
    const names = () => page.locator('[data-index] button[title]').allInnerTexts()
    await expect.poll(names).toEqual(['alpha', 'beta', 'limits.daily', 'limits.monthly'])

    await page.getByRole('button', { name: 'alpha', exact: true }).click()
    await page.getByLabel('Key value').fill('new')
    await page.getByRole('button', { name: 'Save Value' }).click()
    await expect(page.getByText('Rev 5', { exact: true })).toBeVisible()
    expect(await names()).toEqual(['alpha', 'beta', 'limits.daily', 'limits.monthly'])
  })

  test('are all in reach in a bucket of 1500', async ({ page, env }) => {
    const names = Array.from({ length: 1500 }, (_, i) => `s.${String(i).padStart(4, '0')}`)
    for (let i = 0; i < names.length; i += 50) {
      await Promise.all(names.slice(i, i + 50).map((key) => putKVBytes(env.connectionId, BUCKET, key, bytes(key))))
    }
    await page.goto(env.at(`/kv/${BUCKET}`))
    const count = page.getByTestId('kv-key-count')
    await expect(count).toHaveText('1,000 of 1,500 keys')

    await page.getByLabel('Search keys').fill('S.12')
    await expect(count).toHaveText('100 keys')
    await page.getByLabel('Search keys').fill('s.12*')
    await expect(page.getByText('To search for a part of a name, leave them out.')).toBeVisible()
    await page.getByLabel('Search keys').fill('*.1499')
    await expect(count).toHaveText('1 key')

    await page.getByRole('button', { name: 'Clear search' }).click()
    const list = page.locator('div.overflow-auto', { has: page.getByRole('button', { name: 's.0000', exact: true }) })
    await expect(count).toHaveText('1,000 of 1,500 keys')
    await list.evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await page.getByRole('button', { name: 'Load more keys' }).click()
    await expect(count).toHaveText('1,500 keys')
    await page.locator('div.overflow-auto', { has: page.locator('[data-index]') }).first().evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await page.getByRole('button', { name: 's.1499', exact: true }).click()
    await expect(page.getByLabel('Key value')).toHaveValue('s.1499')
  })

  test('come back after a delete, from the history the bucket keeps', async ({ page, env }) => {
    await putKVBytes(env.connectionId, BUCKET, 'plan', bytes('gold\r\n'))
    await call(MANAGEMENT, 'DeleteKVKey', { connectionId: env.connectionId, bucket: BUCKET, key: 'plan' })
    await page.goto(env.at(`/kv/${BUCKET}`))
    await expect(page.getByText('No keys in this bucket')).toBeVisible()

    await flip(page.getByLabel('Show deleted keys'))
    await page.getByRole('button', { name: 'plan', exact: true }).click()
    await expect(page.getByTestId('kv-key-gone')).toContainText('still has its earlier values')
    await page.getByRole('button', { name: 'Restore revision 1' }).click()

    await expect(page.getByLabel('Key value')).toHaveValue('gold\n')
    await expect(page.getByText('deleted', { exact: true })).toHaveCount(0)
    expect(await getKVBytes(env.connectionId, BUCKET, 'plan')).toEqual(bytes('gold\r\n'))
  })

  test('keep the line breaks an editor does not show', async ({ page, env }) => {
    await putKVBytes(env.connectionId, BUCKET, 'crlf', bytes('one\r\ntwo\rthree\n'))
    await page.goto(env.at(`/kv/${BUCKET}?key=crlf`))
    const value = page.getByLabel('Key value')
    await expect(page.getByTestId('kv-line-breaks')).toContainText('mixes')
    await putCaret(value, 'end')
    await value.pressSequentially('four\n')
    await putCaret(value, 'start')
    await value.pressSequentially('0')
    await page.getByRole('button', { name: 'Save Value' }).click()
    await expect(page.getByText('Rev 2', { exact: true })).toBeVisible()
    expect(Buffer.from(await getKVBytes(env.connectionId, BUCKET, 'crlf')).toString()).toBe('0one\r\ntwo\rthree\nfour\r\n')
  })

  test('survive a megabyte in the editor', async ({ page, env }) => {
    const long = `${'0123456789abcdef'.repeat(60_000)}\u0000\t"конец"`
    await putKVBytes(env.connectionId, BUCKET, 'long', bytes(long))
    await page.goto(env.at(`/kv/${BUCKET}?key=long`))
    await expect(page.getByLabel('Key value')).toHaveValue(long)
    await putCaret(page.getByLabel('Key value'), 'end')
    await page.getByLabel('Key value').pressSequentially('!')
    await page.getByRole('button', { name: 'Save Value' }).click()
    await expect(page.getByText('Rev 2', { exact: true })).toBeVisible()
    expect(await getKVBytes(env.connectionId, BUCKET, 'long')).toEqual(bytes(`${long}!`))
  })

  test('a save whose answer is lost is not blamed on somebody else', async ({ page, env }) => {
    await putKVBytes(env.connectionId, BUCKET, 'plain', bytes('old'))
    await page.route('**/PutKVKey', async (route) => {
      await route.fetch()
      await route.abort()
    })
    await page.goto(env.at(`/kv/${BUCKET}?key=plain`))
    await page.getByLabel('Key value').fill('mine')
    await page.getByRole('button', { name: 'Save Value' }).click()
    await expect(page.locator('[data-sonner-toast]').first()).toContainText('holds your value already (revision 2)')
    await expect(page.getByText('Rev 2', { exact: true })).toBeVisible()
    await expect(page.getByText(/changed on the server/)).toHaveCount(0)

    await page.getByRole('button', { name: 'New key', exact: true }).click()
    await page.getByLabel('Key Name').fill('fresh')
    await page.getByLabel('Value', { exact: true }).fill('x')
    await page.getByRole('button', { name: 'Create Key' }).click()
    await expect(page.getByRole('button', { name: 'fresh', exact: true })).toBeVisible()
    await expect(page.getByText('Create New Key')).toHaveCount(1)
  })

  test('live updates catch up after a hidden tab, and say where they paused', async ({ page, env }) => {
    await putKVBytes(env.connectionId, BUCKET, 'plain', bytes('one'))
    await page.goto(env.at(`/kv/${BUCKET}?key=plain`))
    // The words are a part of the switch.
    await page.getByText('Live updates', { exact: true }).click()
    const isLive = page.getByText('Live', { exact: true })
    await expect(isLive).toBeVisible()
    const value = page.getByLabel('Key value')
    await putKVBytes(env.connectionId, BUCKET, 'plain', bytes('seen live'))
    await expect(value).toHaveValue('seen live')

    await setHidden(page, true)
    await putKVBytes(env.connectionId, BUCKET, 'plain', bytes('while hidden'))
    await putKVBytes(env.connectionId, BUCKET, 'other', bytes('x'))
    await setHidden(page, false)
    await expect(value).toHaveValue('while hidden')
    await expect(page.getByRole('button', { name: 'other', exact: true })).toBeVisible()

    await page.getByRole('tab', { name: /Changes/ }).click()
    await expect(page.getByTestId('kv-changes-gap')).toBeVisible()
  })

  test('one that expires without a word leaves the page', async ({ page, env }) => {
    await deleteKVBucket(env.connectionId, BUCKET)
    await createKVBucket(env.connectionId, BUCKET, { ttl: '6s' })
    await page.goto(env.at(`/kv/${BUCKET}`))
    await flip(page.getByLabel('Live updates'))
    await expect(page.getByText('Live', { exact: true })).toBeVisible()
    await putKVBytes(env.connectionId, BUCKET, 'closed', bytes('x'))
    await putKVBytes(env.connectionId, BUCKET, 'open', bytes('x'))
    await page.getByRole('button', { name: 'open', exact: true }).click()
    await expect(page.getByLabel('Key value')).toHaveValue('x')

    await expect(page.getByText('There is no key "open"')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText('No keys in this bucket')).toBeVisible({ timeout: 20_000 })
  })

  test('a purge says that the key itself goes', async ({ page, env }) => {
    await putKVBytes(env.connectionId, BUCKET, 'plain', bytes('alive'))
    await page.goto(env.at(`/kv/${BUCKET}`))
    await page.getByRole('button', { name: 'plain', exact: true }).hover()
    await page.getByRole('button', { name: 'Purge key plain' }).click()
    const question = page.getByRole('dialog', { name: 'Purge Key' })
    await expect(question).toContainText('its current value and every older revision')
    await expect(question).toContainText('alive')
    await question.getByRole('button', { name: 'Purge Key' }).click()
    await expect(page.getByText('No keys in this bucket')).toBeVisible()
  })
})

test.describe('a bucket', () => {
  test('tells at the field which names it takes', async ({ page, env }) => {
    await deleteKVBucket(env.connectionId, 'E2E_NAMED')
    await page.goto(env.at('/kv/new'))
    const name = page.getByLabel('Bucket Name')
    await name.fill('a.b')
    await expect(page.getByText('Use letters without accents, digits, - and _ only.', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create KV Store' })).toBeDisabled()
    await name.fill('  E2E_NAMED  ')
    await page.getByRole('button', { name: 'Create KV Store' }).click()
    await expect(page).toHaveURL(/\/kv\/E2E_NAMED$/)
    await page.getByRole('button', { name: 'New key', exact: true }).click()
    await page.getByLabel('Key Name').fill('a b')
    await expect(page.getByText(/^Use letters without accents, digits and/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create Key' })).toBeDisabled()
    await deleteKVBucket(env.connectionId, 'E2E_NAMED')
  })

  test('that is not there has a screen of its own', async ({ page, env }) => {
    for (const [path, title, back] of [
      ['/kv/nosuch', 'KV bucket "nosuch" not found', 'Back to KV buckets'],
      ['/kv/%20a2%20', 'KV bucket " a2 " not found', 'Back to KV buckets'],
      ['/kv/nosuch/edit', 'KV bucket "nosuch" not found', 'Back to KV buckets'],
      ['/objects/nosuch', 'Object store "nosuch" not found', 'Back to object stores'],
    ]) {
      await page.goto(env.at(path))
      await expect(page.getByRole('heading', { name: title, level: 3 })).toBeVisible()
      await expect(page.getByRole('link', { name: back })).toBeVisible()
      await expect(page.getByRole('button', { name: /New key|Upload|Bucket actions/ })).toHaveCount(0)
    }
  })

  for (const { path, create, remove, menu } of [
    { path: 'kv', create: 'CreateKVBucket', remove: 'DeleteKVBucket', menu: 'Delete KV Store' },
    { path: 'objects', create: 'CreateObjectBucket', remove: 'DeleteObjectBucket', menu: 'Delete Object Store' },
  ]) {
    test(`under /${path} whose delete lost its answer is shown as deleted`, async ({ page, env }) => {
      const bucket = 'E2E_LOST'
      const { connectionId } = env
      await call(MANAGEMENT, remove, { connectionId, bucket }).catch(() => undefined)
      await call(MANAGEMENT, create, { connectionId, config: { bucket } })
      await page.goto(env.at(`/${path}/${bucket}`))
      await page.route(`**/${remove}`, async (route) => {
        await route.fetch()
        await route.abort()
      })
      await page.getByRole('button', { name: 'Bucket actions' }).click()
      await page.getByRole('menuitem', { name: 'Delete bucket…' }).click()
      await page.getByRole('dialog').getByRole('textbox').fill(bucket)
      await page.getByRole('dialog').getByRole('button', { name: menu }).click()
      await expect(page.getByText(/^This (KV bucket|object store) was deleted$/)).toBeVisible()
    })
  }
})
