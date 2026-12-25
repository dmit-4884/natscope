import { deleteStream, publishRaw, recreateStream } from './api'
import { test, expect } from './fixtures'

const STREAM = 'E2E_LIST'
const COUNT = 60

test.describe('the message list', () => {
  test.beforeEach(async ({ env }) => {
    await recreateStream(env.connectionId, STREAM, { subjects: ['e2e.list.>'] })
    for (let i = 1; i <= COUNT; i++) await publishRaw(env.connectionId, `e2e.list.${i}`, `e2e.list.${i}`, '{}')
  })
  test.afterEach(({ env }) => deleteStream(env.connectionId, STREAM))

  test('End and Home keep the keyboard in the list', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/messages`))
    const row = (n: number) => page.getByRole('row').filter({ has: page.getByText(`e2e.list.${n}`, { exact: true }) })
    await row(COUNT).focus()
    await page.keyboard.press('End')
    await expect(row(11)).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(row(12)).toBeFocused()
    await page.keyboard.press('Home')
    await expect(row(COUNT)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByText(`Message #${COUNT}`)).toBeVisible()
  })

  test('the filters open for the keyboard and hand it back', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/messages`))
    const button = page.getByRole('button', { name: 'Filters', exact: true })
    await button.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: 'Filters' })).toBeFocused()
    await page.getByRole('combobox', { name: 'Subject' }).fill('e2e.list.5')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: 'Filters' })).toBeHidden()
    await expect(button).toBeFocused()

    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    await expect(button).toBeFocused()
  })

  test('Back closes a message that covers the list', async ({ page, env }) => {
    await page.setViewportSize({ width: 768, height: 900 })
    await page.goto(env.at('/kv'))
    await page.goto(env.at(`/streams/${STREAM}/messages`))
    const list = page.getByTestId('message-rows')
    await list.evaluate((element) => element.scrollTo(0, 600))
    await page.getByText('e2e.list.45', { exact: true }).click()
    await expect(page.getByText('Message #45')).toBeVisible()

    await page.goBack()
    await expect(page.getByText('Message #45')).toBeHidden()
    await expect(page).toHaveURL(new RegExp(`/streams/${STREAM}/messages$`))
    expect(await list.evaluate((element) => element.scrollTop)).toBe(600)

    // The button closes the same step, so one Back leaves the stream.
    await page.getByText('e2e.list.45', { exact: true }).click()
    await page.getByRole('button', { name: /^Close/ }).first().click()
    await expect(page.getByText('Message #45')).toBeHidden()
    await page.goBack()
    await expect(page).toHaveURL(/\/kv/)
  })

  test('the rows grow with the font of the browser', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/messages`))
    const row = page.getByRole('row').filter({ has: page.getByText(`e2e.list.${COUNT}`, { exact: true }) })
    const height = async () => (await row.boundingBox())!.height
    const usual = await height()
    await page.addStyleTag({ content: 'html { font-size: 24px }' })
    await expect.poll(height).toBeGreaterThanOrEqual(usual * 1.4)
    expect(await row.evaluate((element) => element.scrollHeight <= element.clientHeight + 1)).toBe(true)
  })

  test('Load more keeps the focus while it loads', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/messages`))
    await page.getByRole('combobox', { name: 'Messages at a time' }).click()
    await page.getByRole('option', { name: '25', exact: true }).click()
    const more = page.getByTestId('load-more')
    await expect(page.getByText('Showing 25 messages.')).toBeVisible()
    await more.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByText('Showing 50 messages.')).toBeVisible()
    await expect(more).toBeFocused()
  })

  test('Diff looks the same under the pointer while it is on', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/messages`))
    const diff = page.getByRole('button', { name: 'Diff', exact: true })
    const background = () => diff.evaluate((el) => getComputedStyle(el).backgroundColor)
    const off = await background()
    await diff.click()
    await page.mouse.move(0, 0)
    await expect.poll(background).not.toBe(off)
    await page.waitForTimeout(300)
    const on = await background()
    await diff.hover()
    await page.waitForTimeout(300)
    expect(await background()).toBe(on)
  })
})
