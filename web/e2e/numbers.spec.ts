import { call, deleteStream, recreateStream } from './api'
import { test, expect } from './fixtures'

const STREAM = 'E2E_NUMBERS'

/** The number and duration fields: they read the whole text, say what is wrong with it and never change it on their own. */
test.describe('number and duration fields', () => {
  test.beforeEach(async ({ env }) => {
    await recreateStream(env.connectionId, STREAM, { subjects: ['e2e.numbers'], maxMsgs: '-1', maxBytes: '-1', maxMsgSize: -1 })
  })
  test.afterEach(async ({ env }) => deleteStream(env.connectionId, STREAM))

  const storedConfig = async (connectionId: string) => {
    const { stream } = await call<{ stream: { config: Record<string, unknown> } }>('natscope.nats.streams.v1.StreamsService', 'GetStream', {
      connectionId,
      streamName: STREAM,
    })
    return stream.config
  }

  test('a limit written as 1e6 or 1,000,000 is a million, and what is no whole number is not saved', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/config`))
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByRole('button', { name: 'Limits', exact: true }).click()
    const field = page.getByLabel('Max Messages', { exact: true })
    const save = page.getByRole('button', { name: 'Save Changes' })

    for (const text of ['1.5', '12abc', '99999999999999999999']) {
      await field.fill(text)
      await field.blur()
      await expect(field).toHaveValue(text)
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      await expect(save).toBeDisabled()
    }
    await expect(page.getByTestId('save-blocked-reason')).toHaveText('Fix the value of Max Messages first.')

    await field.fill('1,000,000')
    await field.blur()
    await expect(field).toHaveValue('1000000')
    for (const [text, stored] of [['1e6', '1000000'], ['9007199254740993', '9007199254740993']]) {
      if (await save.isHidden()) await page.getByRole('button', { name: 'Edit', exact: true }).click()
      if (await field.isHidden()) await page.getByRole('button', { name: 'Limits', exact: true }).click()
      await field.fill(text)
      await save.click()
      await expect(page.getByRole('dialog')).toContainText(`"max_msgs": ${stored}`)
      await page.getByRole('button', { name: 'Confirm Changes' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
      expect(await storedConfig(env.connectionId)).toMatchObject({ maxMsgs: stored })
    }
  })

  test('the wheel scrolls the page and leaves the number alone', async ({ page, env }) => {
    await page.setViewportSize({ width: 1000, height: 500 })
    await page.goto(env.at(`/streams/${STREAM}/config`))
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByRole('button', { name: 'Limits', exact: true }).click()
    const field = page.getByLabel('Max Messages', { exact: true })
    await field.click()
    const before = await field.boundingBox()

    await page.mouse.wheel(0, 120)

    await expect.poll(async () => (await field.boundingBox())!.y).toBeLessThan(before!.y)
    await expect(field).toHaveValue('-1')
  })

  test('a consumer takes its ack wait as 30s and the first sequence it shows', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/consumers`))
    await page.getByRole('button', { name: 'Create New Consumer' }).click()
    await page.getByPlaceholder('my-consumer').fill('e2e-numbers')
    await page.getByRole('button', { name: 'Delivery Policy' }).click()
    await page.getByLabel('Deliver Policy').click()
    await page.getByRole('option', { name: 'By Start Sequence' }).click()
    await expect(page.getByLabel('Start Sequence')).toHaveValue('1')
    await page.getByRole('button', { name: 'Acknowledgement' }).click()
    await page.getByLabel('Ack Wait').fill('30')
    await expect(page.getByText('Add a unit, like 30s or 30m')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create Consumer', exact: true })).toBeDisabled()
    await page.getByLabel('Ack Wait').fill('1m30s')
    await page.getByRole('button', { name: 'Create Consumer', exact: true }).click()
    await expect(page.getByText('Consumer "e2e-numbers" created')).toBeVisible()

    const { consumers } = await call<{ consumers: { config: Record<string, unknown> }[] }>(
      'natscope.nats.management.v1.ManagementService',
      'ListConsumers',
      { connectionId: env.connectionId, streamName: STREAM },
    )
    expect(consumers[0].config).toMatchObject({ ackWait: '90s', optStartSeq: '1' })
  })

  test('the JSON view reads durations as text and does not let go of a mistake', async ({ page, env }) => {
    await page.goto(env.at('/streams/new'))
    await page.getByRole('tab', { name: 'JSON View' }).click()
    const json = page.getByLabel('Configuration as JSON')

    await json.fill('{"name": "X", "subjects": ["x"], "max_msgs": 5000, "max_age": "soon"}')
    await expect(page.getByRole('alert')).toContainText('"max_age" is not a duration')
    await expect(page.getByRole('tab', { name: 'Form View' })).toBeDisabled()

    await json.fill('{"name": "X", "subjects": ["x"], "max_msgs": 5000, "max_age": "7d"}')
    await page.getByRole('tab', { name: 'Form View' }).click()
    await expect(page.getByLabel('Max Messages', { exact: true })).toHaveValue('5000')
    await expect(page.getByLabel('Max Age')).toHaveValue('7d')
  })
})
