import { call, ensureStream, publishRaw } from './api'
import { test, expect, flip } from './fixtures'

const LIVE_STREAM = 'E2E_LIVE_FILTER'

test.describe('live view filters', () => {
  test.beforeEach(async ({ env }) => {
    await call('natscope.nats.management.v1.ManagementService', 'DeleteStream', { connectionId: env.connectionId, streamName: LIVE_STREAM }).catch(() => {})
    await ensureStream(env.connectionId, LIVE_STREAM, ['livefilter.>'], -1)
  })

  test('payload and header filters keep other messages out of the feed', async ({ page, env }) => {
    const publish = (subject: string, data: string, tenant: string) =>
      call('natscope.nats.publish.v1.PublishService', 'PublishMessage', {
        connectionId: env.connectionId,
        subject,
        subjectPattern: 'livefilter.>',
        data,
        headers: [{ name: 'Tenant', values: [tenant] }],
      })

    await page.goto(env.at(`/streams/${LIVE_STREAM}/messages`))
    await page.getByRole('button', { name: 'Realtime' }).click()
    await page.getByRole('button', { name: /^Filters/ }).click()
    await expect(page.getByLabel('Start Sequence')).toHaveCount(0)
    await page.getByLabel('Payload Search').fill('ERROR')
    await page.getByLabel('Header', { exact: true }).fill('tenant=acme')
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(page.getByRole('button', { name: 'Connected Realtime' })).toBeVisible()

    await publish('livefilter.wrong-payload', '{"level":"info"}', 'acme')
    await publish('livefilter.wrong-header', '{"level":"error"}', 'other')
    await publish('livefilter.match', '{"level":"error"}', 'acme')

    // The feed keeps the order, so with the last message on screen the others would be there too.
    const rows = page.getByTestId('message-rows').getByRole('row')
    await expect(rows.filter({ hasText: 'livefilter.match' })).toBeVisible()
    await expect(rows).toHaveCount(1)
  })

  test('a filter set while the feed runs hides what does not fit', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${LIVE_STREAM}/messages`))
    await page.getByRole('button', { name: 'Realtime' }).click()
    await expect(page.getByRole('button', { name: 'Connected Realtime' })).toBeVisible()
    const rows = page.getByTestId('message-rows').getByRole('row')
    await publishRaw(env.connectionId, 'livefilter.a', 'livefilter.>', '{"n":1}')
    await publishRaw(env.connectionId, 'livefilter.b', 'livefilter.>', '{"n":2}')
    await expect(rows).toHaveCount(2)

    await page.getByRole('button', { name: /^Filters/ }).click()
    await page.getByLabel('Payload Search').fill('"n":2')
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('livefilter.b')
  })

  test('a regular expression works as in the history search and does not freeze the page', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${LIVE_STREAM}/messages`))
    await page.getByRole('button', { name: 'Realtime' }).click()
    await page.getByRole('button', { name: /^Filters/ }).click()
    await page.getByLabel('Payload Search').fill('^(a+)+(?i)Z$')
    await flip(page.getByRole('switch', { name: /regular expression/i }))
    await page.getByRole('button', { name: 'Apply' }).click()
    await expect(page.getByRole('button', { name: 'Connected Realtime' })).toBeVisible()

    // Sixty letters are enough to keep a backtracking engine busy for years.
    await publishRaw(env.connectionId, 'livefilter.slow', 'livefilter.>', `${'a'.repeat(60)}!`)
    await publishRaw(env.connectionId, 'livefilter.match', 'livefilter.>', 'aaz')

    const rows = page.getByTestId('message-rows').getByRole('row')
    await expect(rows.filter({ hasText: 'livefilter.match' })).toBeVisible()
    await expect(rows).toHaveCount(1)
  })
})
