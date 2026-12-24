import type { Page } from '@playwright/test'
import { deleteBookmarks, deleteStream, messageExists, publishBytes, publishRaw, recreateStream, resetSettings, storedMessage, streamLastSeq } from './api'
import { test, expect, type Env } from './fixtures'

const STREAM = 'E2E_MESSAGES'
const OTHER = 'E2E_MESSAGES_OTHER'
const PATTERN = 'e2e.messages.*'

const rows = (page: Page) => page.getByTestId('message-rows').getByRole('row')
const details = (page: Page) => page.getByRole('complementary')
const publish = async (env: Env, from: number, to: number) => {
  for (let n = from; n <= to; n++) await publishRaw(env.connectionId, `e2e.messages.n${n}`, PATTERN, JSON.stringify({ n }))
}
const open = async (page: Page, env: Env, query = '') => {
  await page.goto(env.at(`/streams/${STREAM}/messages${query}`))
  await expect(rows(page).first()).toBeVisible()
}

test.describe('messages of a stream', () => {
  test.beforeAll(() => resetSettings())
  test.beforeEach(async ({ env }) => {
    // The bookmarks of a stream outlive it, and the page counts them.
    await deleteBookmarks(env.connectionId)
    await recreateStream(env.connectionId, STREAM, { subjects: ['e2e.messages.>'] })
  })
  test.afterEach(async ({ env }) => {
    await deleteBookmarks(env.connectionId)
    await deleteStream(env.connectionId, STREAM)
    await deleteStream(env.connectionId, OTHER)
  })

  test('the list is read again when somebody comes back to the stream', async ({ page, env }) => {
    await recreateStream(env.connectionId, OTHER, { subjects: ['e2e.other'] })
    await publish(env, 1, 2)
    await open(page, env)
    await page.getByRole('link', { name: OTHER }).click()
    await expect(page.getByRole('heading', { name: `Stream: ${OTHER}` })).toBeVisible()
    await publish(env, 3, 3)
    await page.getByRole('link', { name: STREAM, exact: true }).click()
    await expect(rows(page).first()).toContainText('e2e.messages.n3')
  })

  test('a message of a stream made anew is never shown for the one that was open, nor marked in its place', async ({ page, env }) => {
    await publish(env, 1, 3)
    await open(page, env)
    await rows(page).filter({ hasText: 'n2' }).click()
    await expect(page).toHaveURL(/msg=2-\d+/)
    await details(page).getByRole('button', { name: 'Add bookmark' }).click()
    await page.getByRole('button', { name: 'Add a note to #2' }).click()
    await page.getByRole('textbox', { name: 'Note' }).fill('look at this')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('message-note')).toHaveText('look at this')

    await recreateStream(env.connectionId, STREAM, { subjects: ['e2e.messages.>'] })
    await publish(env, 11, 13)

    await expect(page.getByTestId('message-replaced')).toContainText('#2 is another message now', { timeout: 15_000 })
    await expect(rows(page).first()).toContainText('n13')
    await expect(page.getByRole('button', { name: 'Remove bookmark' })).toHaveCount(0)

    await page.reload()
    await expect(page.locator('[data-sonner-toast]')).toContainText('The message the address names is not in this stream')
    await expect(page.getByText('Select a message to view details')).toBeVisible()

    await page.getByTestId('stream-bookmarks').click()
    await expect(page.getByTestId('bookmark')).toContainText('The stream was made anew')
    await expect(page.getByTestId('bookmark')).toContainText('look at this')
  })

  test('bookmarks of two tabs come together, and one opens its message', async ({ page, env, context }) => {
    await publish(env, 1, 3)
    await open(page, env)
    const second = await context.newPage()
    await open(second, env)
    const star = (tab: Page, subject: string) => rows(tab).filter({ hasText: subject }).getByRole('button', { name: 'Add bookmark' }).click()
    await star(page, 'n1')
    await star(second, 'n3')
    for (const tab of [page, second]) await expect(rows(tab).getByRole('button', { name: 'Remove bookmark' })).toHaveCount(2)

    // The key by its place on the keyboard: a Russian layout gives another letter.
    await rows(page).filter({ hasText: 'n2' }).focus()
    await page.evaluate(() => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'и', code: 'KeyB', bubbles: true })))
    await expect(second.getByRole('link', { name: 'Bookmarks of this stream, 3' })).toBeVisible()

    await second.bringToFront()
    await second.getByRole('link', { name: 'Bookmarks of this stream, 3' }).click()
    await second.getByRole('link', { name: `${STREAM} #1` }).click()
    await expect(second.getByRole('heading', { name: 'Message #1' })).toBeVisible()
  })

  test('a message sent again is the stored one byte for byte', async ({ page, env }) => {
    const binary = Uint8Array.from([0xff, 0xfe, 0x00, 0x80])
    const template = new TextEncoder().encode('{"b": 1,  "a":"{{uuid}}"}')
    await publishBytes(env.connectionId, 'e2e.messages.binary', binary, { 'X-Multi': ['one', 'two'], 'Nats-Msg-Id': ['id-1'] })
    await publishBytes(env.connectionId, 'e2e.messages.template', template, { 'X-Template': ['{{uuid}}'] })

    for (const [sequence, text] of [[1, /binary data without a text form/], [2, /\{\{uuid\}\} came with the message/]] as const) {
      await open(page, env, `?msg=${sequence}`)
      await page.getByTestId('resend-message').click()
      await expect(page.getByTestId('original-notice')).toContainText(text)
      if (sequence === 1) await expect(page.getByTestId('original-left-out')).toContainText('Nats-Msg-Id')
      await page.getByRole('button', { name: /^Publish Message/ }).click()
      await expect.poll(() => streamLastSeq(env.connectionId, STREAM)).toBe(2 + sequence)
      const [stored, sent] = await Promise.all([sequence, 2 + sequence].map((n) => storedMessage(env.connectionId, STREAM, n)))
      expect(sent.data).toBe(stored.data)
      const name = sequence === 1 ? 'X-Multi' : 'X-Template'
      expect(sent.headers[name]).toEqual(stored.headers[name])
    }
  })

  test('a deletion whose answer is lost is told from the stream', async ({ page, env }) => {
    await publish(env, 1, 3)
    await open(page, env)
    await rows(page).filter({ hasText: 'n2' }).click()
    await page.route('**/DeleteMessage', async (route) => {
      await route.fetch()
      await route.abort()
    })
    await page.getByTestId('delete-message').click()
    await page.getByTestId('confirm-delete-message-btn').click()

    await expect(page.locator('[data-sonner-toast]')).toContainText('Message #2 deleted')
    await expect(rows(page).filter({ hasText: 'n2' })).toHaveCount(0)
    await expect(page.getByText('Select a message to view details')).toBeVisible()
    expect(await messageExists(env.connectionId, STREAM, 2)).toBe(false)
  })

  test('the arrow keys move the details and load the next page', async ({ page, env }) => {
    await publish(env, 1, 30)
    await open(page, env)
    await page.getByRole('combobox').filter({ hasText: '50' }).click()
    await page.getByRole('option', { name: '25', exact: true }).click()
    await expect(page.getByText('Showing 25 messages.')).toBeVisible()
    await rows(page).first().click()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('heading', { name: 'Message #29' })).toBeVisible()
    await page.keyboard.press('End')
    await expect(page.getByRole('heading', { name: 'Message #6' })).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('heading', { name: 'Message #5' })).toBeVisible()
    await expect(page.getByRole('row', { selected: true })).toContainText('n5')
  })

  test('copying, bookmarks and {{uuid}} work without the clipboard and crypto.randomUUID of a secure page', async ({ page, env }) => {
    await publish(env, 1, 1)
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined })
      Object.defineProperty(crypto, 'randomUUID', { value: undefined })
      document.addEventListener('copy', (event) => {
        document.documentElement.dataset.copied = event.clipboardData?.getData('text/plain') ?? ''
      })
      const set = DataTransfer.prototype.setData
      DataTransfer.prototype.setData = function (type, text) {
        document.documentElement.dataset.copied = text
        return set.call(this, type, text)
      }
    })
    await open(page, env)
    await rows(page).first().click()
    await page.getByRole('button', { name: 'Copy JSON' }).first().click()
    await expect(page.locator('[data-sonner-toast]')).toContainText('Copied the JSON')
    expect(await page.evaluate(() => document.documentElement.dataset.copied)).toBe('{\n  "n": 1\n}')
    await details(page).getByRole('button', { name: 'Add bookmark' }).click()
    await expect(details(page).getByRole('button', { name: 'Remove bookmark' })).toBeVisible()

    await page.goto(env.at(`/streams/${STREAM}/publish`))
    await page.locator('#main-content button', { hasText: 'Select Subject Pattern' }).click()
    await page.getByRole('option', { name: 'e2e.messages.>', exact: true }).click()
    await page.locator('#main-content input[placeholder=">"]').fill('made')
    await page.locator('#main-content .cm-content').click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('{{uuid}}')
    await page.getByRole('button', { name: /^Publish Message/ }).click()
    await expect.poll(() => streamLastSeq(env.connectionId, STREAM)).toBe(2)
    const { data } = await storedMessage(env.connectionId, STREAM, 2)
    expect(Buffer.from(data, 'base64').toString()).toMatch(/^"[0-9a-f-]{36}"$/)
  })

  test('a filter says at its field what is wrong, and a start by number and time searches from both', async ({ page, env }) => {
    await publish(env, 1, 5)
    await open(page, env)
    await page.getByRole('button', { name: 'Filters' }).click()
    const panel = page.getByRole('dialog', { name: 'Filters' })
    await panel.getByLabel('Header', { exact: true }).fill('=abc')
    await expect(panel.getByText('Enter the name of the header before the "=".')).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Apply' })).toBeDisabled()
    await panel.getByLabel('Header', { exact: true }).fill('')
    await panel.getByLabel('Start Sequence').fill('2')
    await panel.getByLabel('Stop at Sequence').fill('4')
    await expect(panel.getByText('The list goes from new to old, so it stops at 2 or below.')).toBeVisible()
    await panel.getByLabel('Stop at Sequence').fill('')
    await panel.getByLabel('Start Sequence').fill('4')
    await panel.getByRole('button', { name: '1h ago' }).click()
    await panel.getByRole('button', { name: 'Apply' }).click()
    await expect(page.getByTestId('search-status')).toContainText('from #4 to #5')
    await expect(rows(page)).toHaveCount(2)
  })
})
