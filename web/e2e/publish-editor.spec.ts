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

  test('Undo stays within the message of the subject', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/publish`))
    const editor = page.locator('#main-content .cm-content')
    const write = async (own: string, text: string) => {
      await page.locator('#main-content button', { hasText: /Select Subject Pattern|e2e_editor/ }).first().click()
      await page.getByLabel('Custom subject').fill(`${subject}.${own}`)
      await page.keyboard.press('Enter')
      if (!text) return
      await editor.click()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.insertText(text)
    }
    await write('one', '{"a":1}')
    await write('two', '{"b":2}')
    await write('one', '')
    await expect(editor).toHaveText('{"a":1}')
    await editor.click()
    await page.keyboard.press('ControlOrMeta+z')
    await expect(editor).toHaveText('{"a":1}')
  })

  test('a file in base64 opens at once and keeps its line, and other long lines wrap', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/publish`))
    await page.locator('#main-content button', { hasText: /Select Subject Pattern|e2e_editor/ }).first().click()
    await page.getByRole('option', { name: `${subject}.>`, exact: true }).click()
    const editor = page.locator('#main-content .cm-content')
    await expect(editor).toHaveClass(/cm-lineWrapping/)
    const paste = async (text: string) => {
      await editor.click()
      await page.keyboard.press('ControlOrMeta+a')
      await editor.evaluate((element, data) => {
        const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true })
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', data)
        Object.defineProperty(event, 'clipboardData', { value: clipboardData })
        element.dispatchEvent(event)
      }, text)
    }
    await paste(JSON.stringify(Array.from({ length: 2_000 }, (_, id) => ({ id, name: `user${id}` }))))
    await expect(editor).toContainText('user1999')
    await expect(editor).toHaveClass(/cm-lineWrapping/)
    await paste(`{\n  "file": "${'QUJD'.repeat(125_000)}"\n}`)
    await expect(page.getByText('488.3 KB').first()).toBeVisible()
    await page.waitForTimeout(500)

    await page.reload()
    await expect(editor).toContainText('"file"', { timeout: 5_000 })
    await expect(editor).not.toHaveClass(/cm-lineWrapping/)
    await editor.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('{}', { delay: 20 })
    await expect(editor).toHaveClass(/cm-lineWrapping/)
  })

  test('a header with two values comes back from a template with both', async ({ page, env }) => {
    const name = `e2e-two-values-${Date.now()}`
    await page.goto(env.at(`/streams/${STREAM}/publish`))
    await page.locator('#main-content button', { hasText: /Select Subject Pattern|e2e_editor/ }).first().click()
    await page.getByRole('option', { name: `${subject}.>`, exact: true }).click()
    for (const [i, value] of ['one', 'two'].entries()) {
      await page.getByRole('button', { name: /Add( header)?$/ }).last().click()
      await page.getByLabel(/^Name of header/).nth(i).fill('X-A')
      await page.getByLabel(/^Value of header/).nth(i).fill(value)
    }
    await page.getByRole('button', { name: /Templates/ }).click()
    await page.getByRole('button', { name: /Save as template/ }).click()
    await page.getByRole('dialog').getByLabel(/^Name/).first().fill(name)
    await page.getByRole('dialog').getByRole('button', { name: /^Save/ }).click()
    await expect(page.getByRole('dialog')).toBeHidden()

    await page.getByRole('button', { name: 'Remove header 1' }).click()
    await page.getByRole('button', { name: 'Remove header 1' }).click()
    await page.getByRole('button', { name: /Templates/ }).click()
    await page.getByText(name, { exact: true }).click()
    await expect(page.getByLabel(/^Value of header/)).toHaveCount(2)
    expect(await page.getByLabel(/^Value of header/).evaluateAll((fields) => fields.map((f) => (f as HTMLInputElement).value))).toEqual(['one', 'two'])
    const { templates } = await call<{ templates: { id: string; name: string }[] }>('natscope.templates.v1.TemplatesService', 'ListTemplates', {})
    for (const t of templates.filter((t) => t.name === name)) await call('natscope.templates.v1.TemplatesService', 'DeleteTemplate', { id: t.id })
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

  test('the keyboard keeps its place when the templates close and a header goes', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/publish`))
    const templates = page.getByTestId('templates-trigger')
    await templates.click()
    await expect(page.getByLabel('Search templates')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Templates' })).toBeHidden()
    await expect(templates).toBeFocused()

    await page.locator('#main-content button', { hasText: /Select Subject Pattern|e2e_editor/ }).first().click()
    await page.getByRole('option', { name: `${subject}.>`, exact: true }).click()
    const add = page.getByTestId('add-header')
    for (const row of [1, 2, 3]) {
      await add.click()
      await page.getByLabel(`Name of header ${row}`).fill(`X-${row}`)
    }
    const removeWithEnter = async (row: number) => {
      await page.getByLabel(`Value of header ${row}`).focus()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
    }
    await removeWithEnter(1)
    await expect(page.getByLabel('Name of header 1')).toBeFocused()
    await expect(page.getByLabel('Name of header 1')).toHaveValue('X-2')
    await removeWithEnter(2)
    await expect(page.getByLabel('Name of header 1')).toBeFocused()
    await removeWithEnter(1)
    await expect(add).toBeFocused()
  })
})
