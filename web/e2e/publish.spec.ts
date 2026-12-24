import type { Page } from '@playwright/test'
import { test, expect, flip, publishUrl, PATTERN, PLAIN_SUBJECT, STREAM, type Env } from './fixtures'
import {
  call,
  deleteStream,
  deleteTemplatesByPrefix,
  getMessageAt,
  publishMessage,
  recreateStream,
  streamLastSeq,
  streamMessageCount,
} from './api'

const TPL_PREFIX = 'E2E-TPL'

async function openPublish(page: Page, env: Env) {
  await page.goto(env.at(publishUrl))
  await expect(page.locator('#main-content').getByText('Subject Pattern', { exact: true })).toBeVisible()
}

async function selectPattern(page: Page, pattern: string) {
  const trigger = page.locator('#main-content button', { hasText: /Select Subject Pattern|e2e\./ }).first()
  await trigger.click()
  await page.getByRole('option', { name: pattern, exact: true }).click()
}

function editor(page: Page) {
  // CodeMirror 6 renders a contenteditable .cm-content instead of a textarea.
  return page.locator('#main-content .cm-content')
}

function history(page: Page) {
  return page.getByRole('complementary')
}

async function setPayload(page: Page, json: string) {
  await editor(page).fill(json)
}

test.describe('publish tab', () => {
  test('smoke: form renders, Validate button is gone in JSON mode', async ({ page, env }) => {
    await openPublish(page, env)
    await selectPattern(page, PLAIN_SUBJECT)
    await expect(editor(page)).toBeVisible()
    await expect(page.getByTestId('templates-trigger')).toBeVisible()
    // JSON mode has no schema — the old always-disabled Validate button must not render.
    await expect(page.getByRole('button', { name: 'Validate' })).toHaveCount(0)
    await expect(page.getByTestId('validation-badge')).toHaveCount(0)
  })

  test('headers persist across tab switches and reloads', async ({ page, env }) => {
    await openPublish(page, env)
    await selectPattern(page, PLAIN_SUBJECT)

    await page.getByTestId('add-header').click()
    await page.getByPlaceholder('Key').fill('X-E2E')
    await page.locator('input[placeholder="Value"]').fill('persisted')

    // Switch to Messages and back — headers must survive the unmount.
    await page.getByTestId('stream-tabs').getByRole('link', { name: 'Messages', exact: true }).click()
    await page.getByTestId('stream-tabs').getByRole('link', { name: 'Publish', exact: true }).click()
    await expect(page.getByPlaceholder('Key')).toHaveValue('X-E2E')

    // Full reload — headers live in the draft.
    await page.reload()
    await expect(page.getByPlaceholder('Key')).toHaveValue('X-E2E')
    await expect(page.locator('input[placeholder="Value"]')).toHaveValue('persisted')
  })

  test('Cmd/Ctrl+Enter publishes from a wildcard input', async ({ page, env }) => {
    await openPublish(page, env)
    await selectPattern(page, PATTERN)

    const slots = page.locator('#main-content input[placeholder="*"]')
    await slots.nth(0).fill('hotkey')
    await slots.nth(1).fill('test')
    await setPayload(page, '{"via":"hotkey"}')

    await slots.nth(1).focus()
    await page.keyboard.press('ControlOrMeta+Enter')

    await expect(page.locator('[data-sonner-toast]').getByText(/Message published/)).toBeVisible()
  })

  test('auto encoding chip is visible and disappears when mode is pinned', async ({ page, env }) => {
    await openPublish(page, env)
    await selectPattern(page, PLAIN_SUBJECT)

    await expect(page.getByTestId('encoding-auto-chip')).toBeVisible()
    await page.getByRole('button', { name: 'JSON', exact: true }).click()
    await expect(page.getByTestId('encoding-auto-chip')).toHaveCount(0)
  })

  test('byte counter shows size and warns above stream max_msg_size', async ({ page, env }) => {
    await openPublish(page, env)
    await selectPattern(page, PLAIN_SUBJECT)

    await setPayload(page, '{"small":1}')
    await expect(page.getByTestId('payload-size')).toContainText('B / 1.0 KB')
    await expect(page.getByTestId('payload-oversize-warning')).toHaveCount(0)

    const big = JSON.stringify({ big: 'x'.repeat(1500) })
    await setPayload(page, big)
    await expect(page.getByTestId('payload-oversize-warning')).toBeVisible()
    await expect(page.getByTestId('payload-size')).toContainText('KB / 1.0 KB')
  })

  test('failed publish lands in history with the error text', async ({ page, env }) => {
    await openPublish(page, env)
    await selectPattern(page, PLAIN_SUBJECT)

    const marker = `fail-${Date.now()}`
    await setPayload(page, JSON.stringify({ marker, pad: 'x'.repeat(1500) }))
    await page.getByRole('button', { name: 'Publish Message' }).click()

    await expect(page.locator('[data-sonner-toast]').getByText(/^Publishing to .+ on local failed: /)).toBeVisible()

    // Narrow the history list down to exactly this attempt (search runs over
    // payload JSON), then expand it — the error text must be shown.
    await page.getByPlaceholder('Search history...').fill(marker)
    const entry = history(page).getByText(PLAIN_SUBJECT).first()
    await expect(entry).toBeVisible()
    await entry.click()
    await expect(page.getByTestId('history-entry-error')).toBeVisible()
  })

  test('history: load into form restores subject, wildcards and payload', async ({ page, env, clipboard }) => {
    await openPublish(page, env)
    await selectPattern(page, PATTERN)

    const marker = `reload-${Date.now()}`
    const slots = page.locator('#main-content input[placeholder="*"]')
    await slots.nth(0).fill('lotX')
    await slots.nth(1).fill('userY')
    await setPayload(page, JSON.stringify({ marker }))
    await page.getByRole('button', { name: 'Publish Message' }).click()
    await expect(page.locator('[data-sonner-toast]').getByText(/Message published/)).toBeVisible()

    // Dirty the form, then restore from history.
    await slots.nth(0).fill('changed')
    await setPayload(page, '{}')

    await page.getByPlaceholder('Search history...').fill(marker)
    const entry = history(page).getByText('e2e.publish.lotX.userY').first()
    await entry.click()
    await page.getByTestId('history-load-into-form').click()

    await expect(editor(page)).toContainText(marker)
    await expect(slots.nth(0)).toHaveValue('lotX')
    await expect(slots.nth(1)).toHaveValue('userY')
    // The header naming the open stream is added on every publish, so the form does not list it.
    await expect(page.getByPlaceholder('Key')).toHaveCount(0)

    // Copy payload puts pretty-printed JSON into the clipboard.
    await page.getByTestId('history-copy-payload').click()
    await expect.poll(clipboard.text).toContain(marker)
  })

  test('templates: save, cross-subject load fills payload, undo restores draft', async ({ page, env }) => {
    const tplName = `${TPL_PREFIX}-${Date.now()}`
    await openPublish(page, env)
    await selectPattern(page, PATTERN)

    const slots = page.locator('#main-content input[placeholder="*"]')
    await slots.nth(0).fill('tpl')
    await slots.nth(1).fill('slot')
    await setPayload(page, '{"from":"template"}')

    await page.getByTestId('save-template').click()
    await page.getByPlaceholder('e.g. orders.create — happy path').fill(tplName)
    await page.getByRole('button', { name: 'Save template' }).click()
    await expect(page.locator('[data-sonner-toast]').getByText(/saved/)).toBeVisible()

    // Move the form to a different subject + payload entirely.
    await selectPattern(page, PLAIN_SUBJECT)
    await setPayload(page, '{"other":"draft"}')

    // Load the template back: subject pattern AND payload must switch together
    // (regression: payload used to land in the previous pattern's draft).
    await page.getByTestId('templates-trigger').click()
    await page.getByPlaceholder('Search by name, subject or type…').fill(tplName)
    await page.getByText(tplName, { exact: true }).click()

    await expect(editor(page)).toContainText(/from.*template/)
    await expect(slots.nth(0)).toHaveValue('tpl')

    // Undo from the toast brings the previous draft back.
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(editor(page)).toContainText(/other.*draft/)

    await deleteTemplatesByPrefix(TPL_PREFIX)
  })

  test('headers editor suggests standard NATS headers and flags duplicates', async ({ page, env }) => {
    await openPublish(page, env)
    await selectPattern(page, PLAIN_SUBJECT)

    await page.getByTestId('add-header').click()
    const firstKey = page.getByPlaceholder('Key').first()
    await firstKey.fill('Nats-Msg-Id')
    await expect(page.getByTestId('header-hint')).toContainText('de-duplication')
    // Known header suggests a helper value.
    await expect(page.locator('input[placeholder="{{uuid}}"]')).toBeVisible()

    await page.getByTestId('add-header').click()
    await page.getByPlaceholder('Key').nth(1).fill('Nats-Msg-Id')
    await expect(page.getByTestId('header-duplicate-warning').first()).toBeVisible()
  })

  test('prefill from last message fills the editor with real data', async ({ page, env }) => {
    const marker = `seeded-${Date.now()}`
    await publishMessage(env.connectionId, PLAIN_SUBJECT, PLAIN_SUBJECT, { marker })

    await openPublish(page, env)
    await selectPattern(page, PLAIN_SUBJECT)
    await setPayload(page, '{}')

    await page.getByTestId('prefill-from-last').click()
    await expect(page.locator('[data-sonner-toast]').getByText(/Loaded message #/)).toBeVisible()
    await expect(editor(page)).toContainText(marker)
  })

  test('publish history entry shows sequence for successful publishes', async ({ page, env }) => {
    await openPublish(page, env)
    await selectPattern(page, PLAIN_SUBJECT)
    await setPayload(page, `{"seq_check":"${Date.now()}"}`)
    await page.getByRole('button', { name: 'Publish Message' }).click()
    await expect(page.locator('[data-sonner-toast]').getByText(/Message published/)).toBeVisible()

    const entry = history(page).getByText(PLAIN_SUBJECT).first()
    await entry.click()
    await expect(history(page).getByText(/seq \d+/)).toBeVisible()
  })
})

test.afterAll(async () => {
  await deleteTemplatesByPrefix(TPL_PREFIX).catch(() => {})
})

// Keep STREAM referenced for documentation purposes in test titles/reports.
void STREAM

test.describe('publish tab layout', () => {
  test('the publish button can be scrolled into view on a short window', async ({ page, env }) => {
    await page.setViewportSize({ width: 1280, height: 700 })
    await openPublish(page, env)
    await selectPattern(page, PLAIN_SUBJECT)

    const button = page.getByRole('button', { name: /publish message/i })
    await page.locator('#main-content').getByText('Subject Pattern', { exact: true }).hover()
    await page.mouse.wheel(0, 5000)
    await expect.poll(() => page.locator('#main-content').evaluate((el) => el.scrollTop)).toBe(0)

    const main = await page.locator('#main-content').boundingBox()
    const box = await button.boundingBox()
    expect(main).not.toBeNull()
    expect(box).not.toBeNull()
    expect(box!.y + box!.height).toBeLessThanOrEqual(main!.y + main!.height)
  })
})

test.describe('publish tab menus', () => {
  test('the templates menu is not cut off before a subject is chosen', async ({ page, env }) => {
    const prefix = `E2E-TPL-MENU-${Date.now()}`
    for (let i = 0; i < 5; i++) {
      await call('natscope.templates.v1.TemplatesService', 'CreateTemplate', {
        name: `${prefix}-${i}`,
        subject: PLAIN_SUBJECT,
        data: '{}',
      })
    }
    try {
      await openPublish(page, env)
      await expect(page.getByText('Select a subject to publish a message')).toBeVisible()

      await page.getByTestId('templates-trigger').click()
      const menu = page.getByPlaceholder(/Search by name/).locator('xpath=ancestor::div[contains(@class,"absolute")][1]')
      await expect(menu).toBeVisible()

      const bottomIsReachable = await menu.evaluate((el) => {
        const r = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 8))
      })
      expect(bottomIsReachable).toBe(true)
    } finally {
      await deleteTemplatesByPrefix(prefix)
    }
  })

  test('plain text goes out as typed, and an empty editor sends no body', async ({ page, env }) => {
    await openPublish(page, env)
    await selectPattern(page, PLAIN_SUBJECT)
    const publish = page.getByRole('button', { name: 'Publish Message' })
    for (const { text, note } of [
      { text: 'hello, {world}', note: 'Not JSON' },
      { text: '', note: 'Empty payload' },
    ]) {
      const before = await streamLastSeq(env.connectionId, STREAM)
      await setPayload(page, text)
      await expect(page.getByTestId('payload-note')).toContainText(note)
      await publish.click()
      await expect.poll(() => streamLastSeq(env.connectionId, STREAM)).toBe(before + 1)
      expect((await getMessageAt(env.connectionId, STREAM, before + 1)).text).toBe(text)
      const entry = history(page).getByRole('button', { name: PLAIN_SUBJECT }).first()
      await expect(entry).toContainText(`${text.length} B`)
      await entry.click()
      await expect(page.getByTestId('history-payload-text')).toHaveText(text || 'No body')
    }
  })

  test('a double click publishes one message', async ({ page, env }) => {
    await openPublish(page, env)
    await selectPattern(page, PLAIN_SUBJECT)
    await setPayload(page, '{"double": true}')
    const before = await streamLastSeq(env.connectionId, STREAM)
    await page.getByRole('button', { name: 'Publish Message' }).dblclick()
    await expect.poll(() => streamLastSeq(env.connectionId, STREAM)).toBe(before + 1)
    await page.getByRole('button', { name: 'Publish Message' }).click()
    await expect.poll(() => streamLastSeq(env.connectionId, STREAM)).toBe(before + 2)
  })
})

test.describe('publish destination', () => {
  const ONE = 'E2E_DEST_ONE'
  const TWO = 'E2E_DEST_TWO'

  test.beforeEach(async ({ env }) => {
    await recreateStream(env.connectionId, ONE, { subjects: ['e2edest.*'], maxMsgs: '100' })
    await recreateStream(env.connectionId, TWO, { subjects: ['e2edest.*.*'], maxMsgs: '100' })
  })
  test.afterEach(async ({ env }) => {
    await deleteStream(env.connectionId, ONE)
    await deleteStream(env.connectionId, TWO)
  })

  test('a wildcard value cannot send the message to another stream', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${ONE}/publish`))
    await page.locator('#main-content button', { hasText: 'Select Subject Pattern' }).click()
    await page.getByRole('option', { name: 'e2edest.*', exact: true }).click()
    const slot = page.locator('#main-content input[placeholder="*"]')
    const publish = page.getByRole('button', { name: 'Publish Message' })

    await slot.fill('eu.created')
    await expect(page.getByTestId('wildcard-error')).toHaveText('* takes one token, and eu.created has 2')
    await expect(publish).toBeDisabled()
    await slot.press('ControlOrMeta+Enter')

    await slot.fill('eu')
    await expect(publish).toBeEnabled()
    await publish.click()
    await expect.poll(() => streamMessageCount(env.connectionId, ONE)).toBe(1)
    expect(await streamMessageCount(env.connectionId, TWO)).toBe(0)
  })

  test('the server refuses a message meant for another stream', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${ONE}/publish`))
    await page.locator('#main-content button', { hasText: 'Select Subject Pattern' }).click()
    await page.getByRole('option', { name: 'e2edest.*', exact: true }).click()
    await page.locator('#main-content input[placeholder="*"]').fill('eu')
    // The page still knows the subjects it loaded, and another stream takes them over meanwhile.
    await deleteStream(env.connectionId, ONE)
    await recreateStream(env.connectionId, TWO, { subjects: ['e2edest.>'], maxMsgs: '100' })

    await page.getByRole('button', { name: 'Publish Message' }).click()
    await expect(page.locator('[data-sonner-toast]').getByText(/^Publishing to .+ on local failed: /)).toBeVisible()
    expect(await streamMessageCount(env.connectionId, TWO)).toBe(0)
  })

  test('a scheduled message still reaches its target', async ({ page, env }) => {
    await recreateStream(env.connectionId, ONE, { subjects: ['e2edest.*'], maxMsgs: '100', allowMsgSchedules: true })
    await page.goto(env.at(`/streams/${ONE}/publish`))
    await page.locator('#main-content button', { hasText: 'Select Subject Pattern' }).click()
    await page.getByRole('option', { name: 'e2edest.*', exact: true }).click()
    await page.locator('#main-content input[placeholder="*"]').fill('plan')
    await setPayload(page, '{"scheduled":true}')
    await page.getByRole('button', { name: /JetStream options/ }).click()
    await flip(page.getByRole('switch', { name: 'Schedule this message' }))
    await page.getByLabel('Schedule type').click()
    await page.getByRole('option', { name: 'Every interval' }).click()
    await page.getByLabel('Interval').fill('1s')
    await page.getByLabel('Target subject').fill('e2edest.target')
    await page.getByRole('button', { name: 'Publish Message' }).click()
    await expect(page.locator('[data-sonner-toast]').getByText(/Message published/)).toBeVisible()

    await expect
      .poll(async () => {
        const last = await streamLastSeq(env.connectionId, ONE)
        return last > 1 ? (await getMessageAt(env.connectionId, ONE, last)).subject : ''
      }, { timeout: 10_000 })
      .toBe('e2edest.target')
  })
})

test.describe('publish and the rest of the stream page', () => {
  test('the shortcut in the template dialog saves the template and publishes nothing', async ({ page, env }) => {
    const name = `${TPL_PREFIX}-KEYS-${Date.now()}`
    await openPublish(page, env)
    await selectPattern(page, PLAIN_SUBJECT)
    await setPayload(page, '{"draft":true}')
    const before = await streamLastSeq(env.connectionId, STREAM)

    await page.getByTestId('save-template').click()
    const field = page.getByPlaceholder('e.g. orders.create — happy path')
    await field.press('ControlOrMeta+Enter')
    await expect(field).toBeVisible()
    await field.fill(name)
    await field.press('ControlOrMeta+Enter')
    await expect(page.locator('[data-sonner-toast]').getByText(`Template "${name}" saved`)).toBeVisible()

    await page.getByTestId('templates-trigger').click()
    await page.getByPlaceholder('Search by name, subject or type…').press('ControlOrMeta+Enter')
    await page.waitForTimeout(300)
    expect(await streamLastSeq(env.connectionId, STREAM)).toBe(before)
  })

  test('a published message is in the message list without a refresh', async ({ page, env }) => {
    const stream = 'E2E_PUBLISH_LIST'
    await recreateStream(env.connectionId, stream, { subjects: ['e2elist.new'], maxMsgs: '100' })
    try {
      await page.goto(env.at(`/streams/${stream}/messages`))
      await expect(page.getByText('No messages', { exact: false }).first()).toBeVisible()
      const tabs = page.getByTestId('stream-tabs')
      await tabs.getByRole('link', { name: 'Publish', exact: true }).click()
      await page.locator('#main-content button', { hasText: 'Select Subject Pattern' }).click()
      await page.getByRole('option', { name: 'e2elist.new', exact: true }).click()
      await page.getByRole('button', { name: 'Publish Message' }).click()
      await expect(page.locator('[data-sonner-toast]').getByText(/Message published/)).toBeVisible()

      await tabs.getByRole('link', { name: 'Messages', exact: true }).click()
      await expect(page.getByTestId('message-rows').getByRole('row')).toContainText('e2elist.new')
    } finally {
      await deleteStream(env.connectionId, stream)
    }
  })
})
