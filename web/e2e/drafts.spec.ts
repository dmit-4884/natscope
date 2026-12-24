import type { Page } from '@playwright/test'
import { call, deleteStream, recreateStream } from './api'
import { test, expect, STREAM, PLAIN_SUBJECT } from './fixtures'

const DRAFTY = 'E2E_DRAFTY'

const editor = (page: Page) => page.locator('#main-content .cm-content')

async function pick(page: Page, subject: string) {
  await page.locator('#main-content button[aria-haspopup="listbox"]').first().click()
  await page.getByRole('option', { name: subject, exact: true }).click()
}

/** Far quicker than `fill` for megabytes of text. */
async function paste(page: Page, text: string) {
  await editor(page).press('ControlOrMeta+a')
  await editor(page).evaluate((element, data) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', data)
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true })
    // Given to the constructor, the data does not arrive in Firefox.
    Object.defineProperty(event, 'clipboardData', { value: clipboardData })
    element.dispatchEvent(event)
  }, text)
}

const updateStream = (connectionId: string, streamName: string, change: object) =>
  call('natscope.nats.management.v1.ManagementService', 'UpdateStream', { connectionId, streamName, ...change })

test.describe('drafts', () => {
  test.afterEach(async ({ env }) => {
    await deleteStream(env.connectionId, DRAFTY).catch(() => undefined)
  })

  test('every tab keeps its own message, a new one starts from the last', async ({ page, context, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/publish`))
    await pick(page, PLAIN_SUBJECT)
    await editor(page).fill('{"tab":"A"}')

    const other = await context.newPage()
    await other.goto(env.at(`/streams/${STREAM}/publish`))
    await expect(editor(other)).toContainText('"A"')
    await editor(other).fill('{"tab":"B"}')

    await page.reload()
    await expect(editor(page)).toContainText('"A"')
    await other.reload()
    await expect(editor(other)).toContainText('"B"')
  })

  test('the encoding and the JetStream options belong to the draft', async ({ page, env }) => {
    await recreateStream(env.connectionId, DRAFTY, { subjects: ['drafty.>'], allowMsgTtl: true })
    await page.goto(env.at(`/streams/${DRAFTY}/publish`))
    await pick(page, 'drafty.>')
    await page.getByLabel('Value for wildcard 1').fill('one')
    await page.getByRole('button', { name: 'JSON', exact: true }).click()
    await page.getByRole('button', { name: /JetStream options/ }).click()
    await page.getByLabel('Message TTL').fill('5m')

    await page.reload()
    await expect(page.getByLabel('Value for wildcard 1')).toHaveValue('one')
    await expect(page.getByTestId('encoding-auto-chip')).toHaveCount(0)
    await page.getByRole('button', { name: /JetStream options/ }).click()
    await expect(page.getByLabel('Message TTL')).toHaveValue('5m')
  })

  test('a subject the stream stops taking keeps the message and says why', async ({ page, env }) => {
    await recreateStream(env.connectionId, DRAFTY, { subjects: ['drafty.>'] })
    await page.goto(env.at(`/streams/${DRAFTY}/publish`))
    await pick(page, 'drafty.>')
    await page.getByLabel('Value for wildcard 1').fill('one')
    await editor(page).fill('{"kept":true}')

    await updateStream(env.connectionId, DRAFTY, { subjects: { values: ['other.>'] } })

    await expect(page.getByTestId('subject-error')).toHaveText('This stream does not take drafty.one. It takes other.>', { timeout: 15_000 })
    await expect(editor(page)).toContainText('"kept"')
    await expect(page.getByRole('button', { name: /publish message/i })).toBeDisabled()
  })

  test('a deleted stream leaves the message to be copied', async ({ page, env }) => {
    await recreateStream(env.connectionId, DRAFTY, { subjects: ['drafty.>'] })
    await page.goto(env.at(`/streams/${DRAFTY}/publish`))
    await pick(page, 'drafty.>')
    await editor(page).fill('{"kept":true}')

    await deleteStream(env.connectionId, DRAFTY)

    await expect(page.getByTestId('publish-stream-gone')).toBeVisible({ timeout: 15_000 })
    await expect(editor(page)).toContainText('"kept"')

    await page.goto(env.at(`/streams/${DRAFTY}/messages`))
    await page.getByRole('link', { name: 'Open your unsent message' }).click()
    await expect(editor(page)).toContainText('"kept"')
  })

  test('a message too large to keep is said to be so, and the others are saved', async ({ page, env }) => {
    await recreateStream(env.connectionId, DRAFTY, { subjects: ['drafty.big', 'drafty.small'] })
    await page.goto(env.at(`/streams/${DRAFTY}/publish`))
    await pick(page, 'drafty.big')
    await expect(editor(page)).toBeVisible()
    await paste(page, `"${'x'.repeat(11_000_000)}"`)
    await expect(page.getByTestId('draft-not-kept')).toBeVisible()

    await page.goto(env.at(`/streams/${STREAM}/publish`))
    await pick(page, PLAIN_SUBJECT)
    await editor(page).fill('{"short":"second"}')
    await page.reload()
    await expect(editor(page)).toContainText('"second"')
  })

  test('a message this tab had no room for comes back from the storage the tabs share', async ({ page, context, env, browserName }) => {
    // Safari keeps half as many characters as the others. A tab has room for one such message and not for two.
    const [length, shown] = browserName === 'webkit' ? [1_500_000, '1.4 MB'] : [3_000_000, '2.9 MB']
    await recreateStream(env.connectionId, DRAFTY, { subjects: ['drafty.big'] })
    await page.goto(env.at(`/streams/${STREAM}/publish`))
    await pick(page, PLAIN_SUBJECT)
    await paste(page, `"${'x'.repeat(length)}"`)
    await expect(page.getByText(shown).first()).toBeVisible()
    const other = await context.newPage()
    await other.goto(env.at(`/streams/${STREAM}/publish`))
    await editor(other).fill('"short"')

    await page.goto(env.at(`/streams/${DRAFTY}/publish`))
    await pick(page, 'drafty.big')
    await paste(page, `"${'y'.repeat(length)}"`)
    await expect(page.getByText(shown).first()).toBeVisible()
    await expect(page.getByTestId('draft-not-kept')).toHaveCount(0)
    await page.reload()
    await expect(page.getByText(shown).first()).toBeVisible()
  })

  test('JSON that is not finished stays when somebody else changes the stream', async ({ page, env }) => {
    await recreateStream(env.connectionId, DRAFTY, { subjects: ['drafty.>'], maxMsgs: '100' })
    await page.goto(env.at(`/streams/${DRAFTY}/config`))
    await page.getByRole('button', { name: 'Edit' }).click()
    await page.getByText('JSON View').click()
    const text = page.getByLabel('Configuration as JSON')
    const broken = (await text.inputValue()).replace(/"max_msgs": 100/, '"description": "mine", "max_msgs": ')
    await text.fill(broken)
    await updateStream(env.connectionId, DRAFTY, { maxMsgs: '80' })

    await expect(page.getByTestId('edit-notice')).toContainText('once the mistake below is fixed', { timeout: 15_000 })
    await expect(text).toHaveValue(broken)
    await text.fill(broken.replace('"max_msgs": ', '"max_msgs": 100'))
    await expect(text).toHaveValue(/"description": "mine"[^]*"max_msgs": 80/)
  })

  test('a number or JSON left with a mistake never comes back as its first digits', async ({ page, env }) => {
    await recreateStream(env.connectionId, DRAFTY, { subjects: ['drafty.>'], maxMsgs: '120000' })
    await page.goto(env.at(`/streams/${DRAFTY}/config`))
    await page.getByRole('button', { name: 'Edit' }).click()
    await page.getByRole('button', { name: /^limits$/i }).click()
    const limit = page.getByLabel('Max Messages', { exact: true })
    await limit.fill('')
    await limit.pressSequentially('1.000.000')
    await expect(page.getByRole('button', { name: 'Save Changes' })).toBeDisabled()
    await page.getByTestId('stream-tabs').getByRole('link', { name: 'Messages' }).click()
    await page.getByTestId('stream-tabs').getByRole('link', { name: 'Config' }).click()
    await page.getByText('JSON View').click()
    const text = page.getByLabel('Configuration as JSON')
    await expect(text).toHaveValue(/"max_msgs": 120000/)

    await text.fill((await text.inputValue()).replace('"max_msgs": 120000', '"max_msgs": 1.000.000'))
    await page.reload()
    await expect(text).toHaveValue(/"max_msgs": 1\.000\.000/)
    await expect(page.getByRole('button', { name: 'Save Changes' })).toBeDisabled()
  })

  test('an edit of a stream comes back marked, on top of what changed meanwhile', async ({ page, env }) => {
    await recreateStream(env.connectionId, DRAFTY, { subjects: ['drafty.>'], maxMsgs: '100' })
    await page.goto(env.at(`/streams/${DRAFTY}/config`))
    await page.getByRole('button', { name: 'Edit' }).click()
    await page.getByPlaceholder('Optional description').fill('mine')
    await page.getByTestId('stream-tabs').getByRole('link', { name: 'Messages' }).click()
    await updateStream(env.connectionId, DRAFTY, { maxMsgs: '80' })
    await page.reload()
    await page.getByTestId('stream-tabs').getByRole('link', { name: 'Config' }).click()

    const notice = page.getByTestId('edit-notice')
    await expect(notice).toContainText('You are back in an edit from')
    await expect(notice).toContainText('Max Messages')
    await expect(page.getByPlaceholder('Optional description')).toHaveValue('mine')

    await page.getByRole('button', { name: 'Save Changes' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('"max_msgs": 80')
    await expect(dialog).not.toContainText('"max_msgs": 100')
    await dialog.getByRole('button', { name: 'Confirm Changes' }).click()
    await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible()
  })
})
