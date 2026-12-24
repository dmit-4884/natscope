import type { Page } from '@playwright/test'
import { call, ensureStream, publishCore, publishRaw } from './api'
import { test, expect, type Env } from './fixtures'

const STREAM = 'E2E_TAIL'
const MANAGEMENT = 'natscope.nats.management.v1.ManagementService'

/** What a tab goes through when another one covers it: headless pages are always visible. */
async function setHidden(page: Page, hidden: boolean) {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (value ? 'hidden' : 'visible') })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
}

const publish = (env: Env, from: number, to: number) =>
  Promise.all(
    Array.from({ length: to - from + 1 }, (_, i) => publishRaw(env.connectionId, `tail.n.${from + i}`, 'tail.>', String(from + i))),
  )

async function startRealtime(page: Page, env: Env, stream = STREAM) {
  await page.goto(env.at(`/streams/${stream}/messages`))
  await page.getByRole('button', { name: 'Realtime' }).click()
  await expect(live(page)).toBeVisible()
}

const live = (page: Page) => page.getByRole('button', { name: 'Connected Realtime' })
const counts = (page: Page) => page.getByTestId('feed-counts')
const rows = (page: Page) => page.getByTestId('message-rows').getByRole('row')

test.describe('realtime', () => {
  test.beforeEach(async ({ env }) => {
    await call(MANAGEMENT, 'DeleteStream', { connectionId: env.connectionId, streamName: STREAM }).catch(() => {})
    await ensureStream(env.connectionId, STREAM, ['tail.>'], -1)
  })

  test('a burst arrives complete, and a hidden tab catches up without a gap', async ({ page, env }) => {
    await startRealtime(page, env)
    await publish(env, 1, 200)
    await expect(counts(page)).toHaveText('200 messages received · the list keeps the last 50')

    await setHidden(page, true)
    await publish(env, 201, 230)
    await setHidden(page, false)

    await expect(counts(page)).toHaveText('230 messages received · the list keeps the last 50')
    await expect(rows(page).first()).toContainText('230')
    await expect(page.getByTestId('feed-gap')).toHaveCount(0)
  })

  test('a pause keeps what came while the tab was hidden', async ({ page, env }) => {
    await startRealtime(page, env)
    await page.getByRole('button', { name: 'Pause' }).click()
    await publish(env, 1, 10)
    await expect(page.getByRole('button', { name: 'Resume (+10)' })).toBeVisible()
    await setHidden(page, true)
    await publish(env, 11, 15)
    await setHidden(page, false)

    await page.getByRole('button', { name: 'Resume (+15)' }).click()
    await expect(rows(page)).toHaveCount(15)
  })

  test('messages a filter hid show up once it is gone', async ({ page, env }) => {
    await startRealtime(page, env)
    await page.getByRole('button', { name: /^Filters/ }).click()
    await page.getByLabel('Subject', { exact: true }).fill('tail.keep.*')
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(live(page)).toBeVisible()
    for (const subject of ['keep.1', 'other.1', 'other.2', 'keep.2']) await publishRaw(env.connectionId, `tail.${subject}`, 'tail.>', 'x')
    await expect(rows(page)).toHaveCount(2)

    await page.getByRole('button', { name: 'Remove Subject filter' }).click()
    await expect(rows(page)).toHaveCount(4)
  })

  test('a subject the stream gets later is watched too', async ({ page, env }) => {
    await startRealtime(page, env)
    await call(MANAGEMENT, 'UpdateStream', { connectionId: env.connectionId, streamName: STREAM, subjects: { values: ['tail.>', 'tail2.>'] } })
    await publishRaw(env.connectionId, 'tail2.a', 'tail2.>', 'x')
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page)).toContainText('tail2.a')
  })

  test('a click on a live message replaces the one the link opened, and the list comes back after another page', async ({ page, env }) => {
    await publish(env, 1, 3)
    await page.goto(env.at(`/streams/${STREAM}/messages?msg=history-2`))
    await expect(page.getByRole('heading', { name: 'Message #2' })).toBeVisible()
    await page.getByRole('button', { name: 'Realtime' }).click()
    await expect(live(page)).toBeVisible()
    await publish(env, 4, 4)

    await rows(page).first().click()
    await expect(page.getByRole('heading', { name: 'Message #4' })).toBeVisible()
    await expect(page).toHaveURL(/msg=history-4/)
    await expect(page.getByTestId('delete-message')).toBeVisible()

    await page.getByRole('main').getByRole('link', { name: 'Config' }).click()
    await publish(env, 5, 5)
    await page.getByRole('main').getByRole('link', { name: 'Messages' }).click()
    await expect(rows(page)).toHaveCount(2)
  })

  test('a tab too many says why it is not live and can take over', async ({ page, env, context }) => {
    const tabs = [page]
    for (let i = 0; i < 3; i++) tabs.push(await context.newPage())
    for (const tab of tabs) await startRealtime(tab, env)

    const fifth = await context.newPage()
    await fifth.goto(env.at(`/streams/${STREAM}/messages`))
    await fifth.getByRole('button', { name: 'Realtime' }).click()
    await expect(fifth.getByTestId('live-notice')).toContainText('other tabs of this browser are')
    await fifth.getByRole('button', { name: 'Make it live here' }).click()

    await expect(live(fifth)).toBeVisible()
    await expect(page.getByTestId('live-notice')).toContainText('another tab went live instead')
    await tabs[1].close()
    await expect(live(page)).toBeVisible({ timeout: 8_000 })
  })

  test('core NATS keeps no copy, so a hidden Subscribe tab shows the hole', async ({ page, env }) => {
    const subject = `e2e.hole.${Date.now()}`
    await page.goto(env.at('/subscribe'))
    await page.getByLabel('Subjects').fill(subject)
    await page.getByLabel('Subjects').press('Enter')
    await expect(page.getByTestId('subscribe-status')).toHaveText('Live')
    await publishCore(env.connectionId, subject, 'before')
    await expect(rows(page)).toHaveCount(1)

    await setHidden(page, true)
    await publishCore(env.connectionId, subject, 'missed')
    await setHidden(page, false)
    await expect(page.getByTestId('subscribe-status')).toHaveText('Live')
    await publishCore(env.connectionId, subject, 'after')

    await expect(rows(page)).toHaveCount(3)
    await expect(rows(page).nth(1)).toContainText('this tab was in the background')
  })

  test('nothing is said about consumers of a message that left the stream', async ({ page, env }) => {
    await call(MANAGEMENT, 'CreateConsumer', { connectionId: env.connectionId, streamName: STREAM, name: 'worker', ackPolicy: 0 })
    await startRealtime(page, env)
    await publish(env, 1, 2)
    await rows(page).first().click()
    await expect(page.getByTestId('message-consumers')).not.toContainText('no longer in the stream')
    await call(MANAGEMENT, 'PurgeStream', { connectionId: env.connectionId, streamName: STREAM })
    await rows(page).nth(1).click()
    await expect(page.getByTestId('message-consumers')).toContainText('unknown, the message is no longer in the stream')
  })
})
