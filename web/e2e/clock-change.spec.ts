import { deleteStream, recreateStream } from './api'
import { test, expect, flip } from './fixtures'

const STREAM = 'E2E_CLOCKS'

test.use({ timezoneId: 'Europe/Berlin' })

/** The hour the clocks skip in spring and the one that comes twice in autumn. */
test.describe('the nights the clocks change', () => {
  test.beforeEach(async ({ env }) => {
    await recreateStream(env.connectionId, STREAM, { subjects: ['e2e.clocks'], allowMsgSchedules: true })
  })
  test.afterEach(async ({ env }) => deleteStream(env.connectionId, STREAM))

  test('a schedule refuses the skipped hour and says which repeated hour it takes', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/publish`))
    await page.locator('#main-content button', { hasText: 'Select Subject Pattern' }).click()
    await page.getByRole('option', { name: 'e2e.clocks' }).click()
    await page.getByRole('button', { name: /JetStream options/ }).click()
    await flip(page.getByLabel('Schedule this message'))
    const at = page.getByLabel('Publish at')

    await at.fill('2031-03-30T02:30')
    await expect(at).toHaveValue('2031-03-30T02:30')
    await expect(page.getByText('The clocks go forward that night and skip 02:30. Pick another time.').first()).toBeVisible()

    await at.fill('2031-10-26T02:30')
    await expect(page.getByText('02:30 comes twice. This is the first one, UTC+2.')).toBeVisible()
  })

  test('a filter does not start at the skipped hour', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/messages`))
    await page.getByRole('button', { name: 'Filters' }).click()
    await page.getByLabel('Start date').fill('2026-03-29')
    await page.getByLabel('Start time').fill('02:30')

    await expect(page.getByRole('alert')).toContainText('skip 02:30')
    await expect(page.getByRole('button', { name: 'Apply' })).toBeDisabled()
  })
})
