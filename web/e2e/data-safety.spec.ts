import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { call, createKVBucket, deleteKVBucket, ensureStream, publishRaw } from './api'
import { test, expect } from './fixtures'

const SAFE_STREAM = 'E2E_SAFETY'
const BIG_ID = '9007199254740993'
const PAST_PREVIEW_BYTES = 6_000

const url = `/streams/${SAFE_STREAM}/messages`

function details(page: Page) {
  return page.getByRole('complementary', { name: 'Details panel' })
}

async function storedText(connectionId: string, sequence: number): Promise<string> {
  const res = await call<{ message?: { dataBase64?: string } }>('natscope.nats.messages.v1.MessagesService', 'GetMessage', {
    connectionId,
    streamName: SAFE_STREAM,
    sequence: String(sequence),
  })
  return Buffer.from(res.message?.dataBase64 ?? '', 'base64').toString()
}

test.describe('data safety', () => {
  test.beforeEach(async ({ env }) => {
    await call('natscope.nats.management.v1.ManagementService', 'DeleteStream', { connectionId: env.connectionId, streamName: SAFE_STREAM }).catch(() => {})
    await ensureStream(env.connectionId, SAFE_STREAM, ['safety.>'], -1)
  })

  test('a 64-bit ID is published, shown and formatted with every digit', async ({ page, env }) => {
    await page.goto(`/streams/${SAFE_STREAM}/publish`)
    await page.getByText('Select Subject Pattern').click()
    await page.getByRole('option', { name: 'safety.>' }).click()
    await page.getByRole('main').locator('input').last().fill('ids')
    await page.locator('.cm-content').fill(`{"id": ${BIG_ID}}`)
    await page.getByRole('button', { name: /^Format JSON/ }).click()
    await expect(page.locator('.cm-content')).toContainText(BIG_ID)
    await page.getByRole('button', { name: 'Publish Message' }).click()
    await expect.poll(() => storedText(env.connectionId, 1).catch(() => '')).toBe(`{"id":${BIG_ID}}`)

    await page.goto(url)
    await page.getByRole('row').filter({ hasText: 'safety.ids' }).click()
    await expect(details(page)).toContainText(BIG_ID)
  })

  test('a slow full load does not pull the view back from the message picked meanwhile', async ({ page, env }) => {
    await publishRaw(env.connectionId, 'safety.big', 'safety.>', JSON.stringify({ pad: 'x'.repeat(PAST_PREVIEW_BYTES) }))
    await publishRaw(env.connectionId, 'safety.small', 'safety.>', '{"n":2}')
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route('**/natscope.nats.messages.v1.MessagesService/GetMessage', async (route) => {
      await held
      await route.continue()
    })

    await page.goto(url)
    await page.getByRole('row').filter({ hasText: 'safety.big' }).click()
    await expect(details(page).getByText('Message #1')).toBeVisible()
    await page.getByTestId('resend-message').click()
    await page.getByRole('row').filter({ hasText: 'safety.small' }).click()
    await expect(details(page).getByText('Message #2')).toBeVisible()
    const answered = page.waitForResponse((r) => r.url().endsWith('/GetMessage'))
    release()
    await answered

    await page.getByTestId('delete-message').click()
    await expect(page.getByRole('dialog')).toContainText('#2')
    await expect(details(page).getByRole('heading', { name: 'Message #2' })).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`${SAFE_STREAM}/messages`))
  })

  test('the default export holds the whole payload of a large message', async ({ page, env }) => {
    const pad = 'y'.repeat(PAST_PREVIEW_BYTES)
    await publishRaw(env.connectionId, 'safety.export', 'safety.>', JSON.stringify({ pad }))
    await page.goto(url)
    await page.getByRole('button', { name: 'Export' }).click()
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-confirm').click()])

    const rows = JSON.parse(readFileSync(await download.path(), 'utf-8')) as { data: { pad: string } }[]
    expect(rows[0].data.pad).toBe(pad)
  })

  test('Create Key refuses a key that exists', async ({ page, env }) => {
    const bucket = `e2e-safety-${Date.now()}`
    await createKVBucket(env.connectionId, bucket)
    try {
      for (const value of ['precious', 'oops']) {
        await page.goto(`/kv/${bucket}`)
        await page.getByRole('button', { name: 'Create New Key' }).click()
        await page.getByPlaceholder('my.key.name').fill('limit')
        await page.locator('textarea').last().fill(value)
        await page.getByRole('button', { name: 'Create Key', exact: true }).click()
        await expect(page.locator('[data-sonner-toast]').first()).toContainText(value === 'oops' ? 'already exists' : 'saved')
      }
      const got = await call<{ entry?: { value?: string } }>('natscope.nats.management.v1.ManagementService', 'GetKVKey', {
        connectionId: env.connectionId,
        bucket,
        key: 'limit',
      })
      expect(Buffer.from(got.entry?.value ?? '', 'base64').toString()).toBe('precious')
    } finally {
      await deleteKVBucket(env.connectionId, bucket)
    }
  })
})
