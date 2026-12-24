import { test, expect } from './fixtures'
import { call, publishRaw } from './api'

// Covers Streams > Consumers: create a durable consumer with ack/delivery/
// replay/filter fields, pause, resume, delete — its own throwaway stream.
test.describe('Stream consumers', () => {
  test('create, pause, resume, delete a durable consumer', async ({ page, env }) => {
    const streamName = `E2E_CONS_${Date.now()}`
    await page.goto(env.at('/streams/new'))
    await page.getByPlaceholder('my-stream').fill(streamName)
    await page.getByPlaceholder('orders.>').fill(`${streamName.toLowerCase()}.>`)
    await page.getByRole('button', { name: 'Create Stream' }).click()
    await expect(page).toHaveURL(new RegExp(`/streams/${streamName}/messages`))

    await page.goto(env.at(`/streams/${streamName}/consumers`))
    await page.getByRole('button', { name: 'Create New Consumer' }).click()

    const durableName = 'e2e-durable-consumer'
    await page.getByLabel('Name', { exact: true }).fill(durableName)
    await page.getByLabel('Subject 1', { exact: true }).fill(`${streamName.toLowerCase()}.>`)

    await page.getByLabel('Ack Policy').selectOption('Explicit')
    await page.getByLabel('Max Deliver').fill('5')

    await page.getByLabel('Replay Policy').selectOption('Original')

    await page.getByRole('button', { name: 'Create Consumer' }).click()

    // The new consumer opens next to the list that holds it.
    await expect(page.getByRole('heading', { name: durableName })).toBeVisible({ timeout: 10_000 })
    await expect(page.getByText(durableName, { exact: true })).toHaveCount(2)

    // ConsumerInfo proto has no `paused` field (only Pause/ResumeConsumerResponse
    // do); verify pause state via the raw nats.go JSON blob (`.raw`) instead.
    const isPaused = async () => {
      const res = await call<{ consumers?: Array<{ name: string; raw?: string }> }>(
        'natscope.nats.management.v1.ManagementService',
        'ListConsumers',
        { connectionId: env.connectionId, streamName },
      )
      const raw = res.consumers?.find((c) => c.name === durableName)?.raw
      return raw ? (JSON.parse(raw).paused ?? false) : false
    }

    await page.getByRole('button', { name: 'Pause', exact: true }).click()
    await page.getByRole('button', { name: 'Pause', exact: true }).last().click()
    await expect.poll(isPaused, { timeout: 10_000 }).toBe(true)

    await page.getByRole('button', { name: 'Resume', exact: true }).click()
    await expect.poll(isPaused, { timeout: 10_000 }).toBe(false)

    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: /^Delete/ }).click()
    await expect(page.getByText('Select a consumer to edit or create a new one')).toBeVisible({ timeout: 10_000 })

    // Cleanup the stream itself.
    await page.goto(env.at(`/streams/${streamName}/config`))
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByPlaceholder(streamName).fill(streamName)
    await page.getByRole('dialog').getByRole('button', { name: /^Delete/ }).click()
  })
})

const MANAGEMENT = 'natscope.nats.management.v1.ManagementService'

test.describe('Consumer form and tab', () => {
  const STREAM = `E2E_CONS_FORM_${Date.now()}`
  const subject = STREAM.toLowerCase()
  const list = (connectionId: string) =>
    call<{ consumers?: { name: string; config: Record<string, unknown> }[] }>(MANAGEMENT, 'ListConsumers', { connectionId, streamName: STREAM })

  test.beforeAll(async ({ env }) => {
    await call(MANAGEMENT, 'CreateStream', { connectionId: env.connectionId, name: STREAM, subjects: [`${subject}.>`] })
  })
  test.afterAll(async ({ env }) => {
    await call(MANAGEMENT, 'DeleteStream', { connectionId: env.connectionId, streamName: STREAM })
  })

  test('creates a push consumer from the defaults, moves it to another subject and opens the new one each time', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/consumers`))
    await page.getByRole('button', { name: 'Create New Consumer' }).click()
    await page.getByLabel('Name', { exact: true }).fill('push')
    await page.getByRole('button', { name: 'Push Delivery' }).click()
    await page.getByLabel('Deliver Subject').fill('e2e.to.a')
    await page.getByRole('button', { name: 'Create Consumer', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'push', exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'New', exact: true }).click()
    await page.getByLabel('Name', { exact: true }).fill('push')
    await expect(page.getByTestId('consumer-blocked-reason')).toContainText('has a consumer "push" already')
    await page.getByLabel('Name', { exact: true }).fill('second')
    await page.getByLabel('Subject 1', { exact: true }).fill('nothing.like.it')
    await expect(page.getByTestId('consumer-warning')).toContainText('Nothing will come from this filter')
    await page.getByRole('button', { name: 'Create Consumer', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'second', exact: true })).toBeVisible()
    await expect(page.getByTestId('consumer-problems')).toContainText('Filter matches nothing')

    await page.getByRole('link', { name: /^push/ }).click()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByRole('button', { name: 'Push Delivery' }).click()
    await page.getByLabel('Deliver Subject').fill('e2e.to.b')
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await page.getByRole('dialog').getByRole('button', { name: /Apply|Confirm|Save/ }).click()
    await expect(page.getByText('Consumer "push" updated')).toBeVisible()
    const { consumers } = await list(env.connectionId)
    expect(consumers?.find((c) => c.name === 'push')?.config).toMatchObject({ deliverSubject: 'e2e.to.b' })
  })

  test('lets the server name an ephemeral consumer and leaves Ack Wait to Backoff', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/consumers`))
    await page.getByRole('button', { name: 'New', exact: true }).click()
    await page.getByRole('checkbox', { name: 'Ephemeral' }).check()
    await page.getByTestId('field-Backoff').getByRole('button', { name: 'Add' }).click()
    await expect(page.getByLabel('Ack Wait')).not.toBeEditable()
    await page.getByRole('button', { name: 'Lifetime & Storage' }).click()
    await page.getByLabel('Inactive Threshold').fill('5m')
    await page.getByRole('button', { name: 'Create Consumer', exact: true }).click()
    await expect(page.getByText(/Consumer ".+" created/)).toBeVisible()
    await expect(page.getByText('Ephemeral', { exact: true }).last()).toBeVisible()
  })

  test('sees what others do without a reload, and says when the open consumer is gone', async ({ page, env }) => {
    await call(MANAGEMENT, 'CreateConsumer', { connectionId: env.connectionId, streamName: STREAM, name: 'theirs' })
    await page.goto(env.at(`/streams/${STREAM}/consumers?consumer=theirs`))
    await expect(page.getByRole('heading', { name: 'theirs', exact: true })).toBeVisible()
    await call(MANAGEMENT, 'DeleteConsumer', { connectionId: env.connectionId, streamName: STREAM, consumerName: 'theirs' })
    await expect(page.getByText('Consumer "theirs" not found')).toBeVisible({ timeout: 12_000 })
  })
})

test.describe('Consumer reset', () => {
  test('resets a consumer to a stream sequence', async ({ page, env }) => {
    const info = await call<{ serverInfo?: { capabilities?: { consumerReset?: boolean } } }>(
      'natscope.nats.stats.v1.StatsService',
      'GetServerInfo',
      { connectionId: env.connectionId },
    )
    test.skip(!info.serverInfo?.capabilities?.consumerReset, 'connected NATS server predates consumer reset (2.14)')

    const streamName = `E2E_RESET_${Date.now()}`
    const subject = `${streamName.toLowerCase()}.msg`
    await call(MANAGEMENT, 'CreateStream', {
      connectionId: env.connectionId,
      name: streamName,
      subjects: [`${streamName.toLowerCase()}.>`],
    })
    try {
      for (let i = 0; i < 5; i++) await publishRaw(env.connectionId, subject, subject, `{"n":${i}}`)
      await call(MANAGEMENT, 'CreateConsumer', { connectionId: env.connectionId, streamName, name: 'replay' })

      const numPending = async () => {
        const res = await call<{ consumers?: Array<{ name: string; numPending?: string }> }>(
          MANAGEMENT,
          'ListConsumers',
          { connectionId: env.connectionId, streamName },
        )
        return Number(res.consumers?.find((c) => c.name === 'replay')?.numPending ?? 0)
      }

      await page.goto(env.at(`/streams/${streamName}/consumers`))
      await page.getByText('replay', { exact: true }).click()
      await expect(page.getByRole('heading', { name: 'replay' })).toBeVisible()

      await page.getByRole('button', { name: 'Reset', exact: true }).click()
      await page.getByLabel('Start from stream sequence (optional)').fill('3')
      await page.getByRole('button', { name: 'Reset', exact: true }).last().click()

      await expect(page.getByText('Consumer "replay" reset; delivery restarts at stream sequence 3')).toBeVisible({
        timeout: 10_000,
      })
      await expect.poll(numPending, { timeout: 10_000 }).toBe(3)
    } finally {
      await call(MANAGEMENT, 'DeleteStream', { connectionId: env.connectionId, streamName })
    }
  })
})
