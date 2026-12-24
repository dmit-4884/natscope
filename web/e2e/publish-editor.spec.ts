import { test, expect } from './fixtures'
import { call, getMessageAt } from './api'

const MANAGEMENT = 'natscope.nats.management.v1.ManagementService'

test.describe('Publish editor', () => {
  const STREAM = `E2E_EDITOR_${Date.now()}`
  const subject = STREAM.toLowerCase()

  test.beforeAll(async ({ env }) => {
    await call(MANAGEMENT, 'CreateStream', { connectionId: env.connectionId, name: STREAM, subjects: [`${subject}.>`] })
  })
  test.afterAll(async ({ env }) => {
    await call(MANAGEMENT, 'DeleteStream', { connectionId: env.connectionId, streamName: STREAM })
  })

  test('sends what the editor shows after a format in the middle of typing', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/publish`))
    await page.locator('#main-content button', { hasText: /Select Subject Pattern|e2e_editor/ }).first().click()
    await page.getByRole('option', { name: `${subject}.>`, exact: true }).click()
    await page.getByLabel('Value for wildcard 1').fill('a')
    const editor = page.locator('#main-content .cm-content')
    await editor.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('{"id":"abc","qty":1', { delay: 5 })
    // The editor closes the bracket by itself, so the cursor stands before it.
    await page.keyboard.press('ControlOrMeta+s')
    await page.keyboard.type('00, "dry": true', { delay: 60 })
    await expect(editor).toContainText('"qty": 100, "dry": true')
    await page.waitForTimeout(500)
    const shown = (await editor.locator('.cm-line').allInnerTexts()).join('\n')

    await page.getByRole('button', { name: 'Publish Message' }).click()
    await expect(page.getByText(/Message published to/)).toBeVisible()
    const { text: sent } = await getMessageAt(env.connectionId, STREAM, 1)
    expect(sent.replace(/\u00a0/g, ' ')).toBe(shown)
    expect(JSON.parse(sent)).toEqual({ id: 'abc', qty: 100, dry: true })
  })

  test('Tab leaves the editor, and Undo takes a format back', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/publish`))
    await page.locator('#main-content button', { hasText: /Select Subject Pattern|e2e_editor/ }).first().click()
    await page.getByRole('option', { name: `${subject}.>`, exact: true }).click()
    const editor = page.locator('#main-content .cm-content')
    await editor.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('{"n":{{unix}},"id":"{{uuid}}"}')
    await page.keyboard.press('ControlOrMeta+s')
    await expect(editor.locator('.cm-line')).toHaveCount(4)
    await page.keyboard.press('ControlOrMeta+z')
    await expect(editor).toHaveText('{"n":{{unix}},"id":"{{uuid}}"}')

    await page.keyboard.press('Tab')
    await expect(editor).not.toBeFocused()
  })
})
