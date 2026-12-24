import type { Page } from '@playwright/test'
import { call, deleteStream, publishRaw, recreateStream, streamMessageCount } from './api'
import { test, expect } from './fixtures'

const STREAM = 'E2E_SETTINGS'
const OTHER = 'E2E_SETTINGS_OTHER'

const stored = async (connectionId: string, streamName = STREAM) => {
  const { stream } = await call<{ stream: { config: Record<string, unknown> } }>('natscope.nats.streams.v1.StreamsService', 'GetStream', { connectionId, streamName })
  return stream.config
}
const edit = async (page: Page, section?: string) => {
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  if (section) await page.getByRole('button', { name: section, exact: true }).click()
}

/** What NATS refuses or deletes is said before it happens. */
test.describe('stream settings', () => {
  test.beforeEach(async ({ env }) => {
    await deleteStream(env.connectionId, OTHER)
    await recreateStream(env.connectionId, STREAM, { subjects: ['e2e.settings.>'] })
    for (let i = 0; i < 5; i++) await publishRaw(env.connectionId, `e2e.settings.${i % 2}`, 'e2e.settings.>', 'x')
  })
  test.afterEach(async ({ env }) => {
    await deleteStream(env.connectionId, STREAM)
    await deleteStream(env.connectionId, OTHER)
  })

  test('a lower limit says how many messages it deletes and asks for the name', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/config`))
    await edit(page, 'Limits')
    await page.getByLabel('Max Messages', { exact: true }).fill('2')
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await expect(page.getByTestId('limit-loss')).toContainText('deletes 3 stored messages')
    const confirm = page.getByRole('button', { name: 'Confirm Changes' })
    await expect(confirm).toBeDisabled()
    await page.getByRole('dialog').getByPlaceholder(STREAM).fill(STREAM)
    await confirm.click()
    await expect.poll(() => streamMessageCount(env.connectionId, STREAM)).toBe(2)
  })

  test('a purge counts what its options match', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/config`))
    await page.getByRole('button', { name: 'Purge', exact: true }).click()
    const count = page.getByTestId('purge-count')
    await expect(count).toContainText('deletes all 5 messages')
    await page.getByLabel('Subject filter').fill('e2e.typo')
    await expect(count).toContainText('Nothing matches')
    await page.getByLabel('Subject filter').fill('e2e.settings.1')
    await expect(count).toContainText('deletes 2 messages')
    await page.getByRole('dialog').getByPlaceholder(STREAM).fill(STREAM)
    await page.getByRole('button', { name: 'Purge stream', exact: true }).click()
    await expect.poll(() => streamMessageCount(env.connectionId, STREAM)).toBe(3)
  })

  test('a refused subject names the stream that has it, at the field', async ({ page, env }) => {
    await page.goto(env.at('/streams/new'))
    await page.getByPlaceholder('my-stream').fill(` ${OTHER} `)
    await page.getByPlaceholder('orders.>').fill('e2e.settings.new')
    await page.getByRole('button', { name: 'Create Stream' }).click()
    await expect(page.getByTestId('field-Subjects')).toContainText(`Subjects overlap with ${STREAM} (e2e.settings.>)`)
    await page.getByRole('tab', { name: 'JSON View' }).click()
    await expect(page.getByRole('main').getByText(`Subjects overlap with ${STREAM} (e2e.settings.>)`)).toBeVisible()
    await page.getByRole('tab', { name: 'Form View' }).click()
    await page.getByPlaceholder('orders.>').fill('e2e.other')
    await page.getByRole('button', { name: 'Create Stream' }).click()
    await expect(page).toHaveURL(new RegExp(`/streams/${OTHER}/messages`))
  })

  test('a mirror name that is taken back leaves the subjects, and sources need none', async ({ page, env }) => {
    await page.goto(env.at('/streams/new'))
    await page.getByPlaceholder('my-stream').fill(OTHER)
    await page.getByPlaceholder('orders.>').fill('keepme.>')
    await page.getByRole('button', { name: 'Mirror', exact: true }).click()
    await page.getByLabel('Source stream name').fill(STREAM)
    await page.getByLabel('Source stream name').fill('')
    await expect(page.getByPlaceholder('orders.>')).toHaveValue('keepme.>')
    await page.getByPlaceholder('orders.>').fill('')
    await page.getByRole('button', { name: 'Sources', exact: true }).click()
    await page.getByRole('button', { name: 'Add source' }).click()
    await page.getByTestId('field-Sources').getByLabel('Source stream name').fill(STREAM)
    await page.getByRole('button', { name: 'Create Stream' }).click()
    await expect(page).toHaveURL(new RegExp(`/streams/${OTHER}/messages`))
    expect(await stored(env.connectionId, OTHER)).toMatchObject({ sources: [{ name: STREAM }] })
  })

  test('an edit changes what NATS lets change and locks the rest', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/config`))
    await edit(page, 'Advanced Options')
    await page.getByLabel('No Ack').check()
    await page.getByLabel('Deny Delete').check()
    await expect(page.getByLabel('Counter Stream')).toBeDisabled()
    await page.getByRole('button', { name: 'Mirror', exact: true }).click()
    await expect(page.getByLabel('Source stream name')).toBeDisabled()
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await page.getByRole('button', { name: 'Confirm Changes' }).click()
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
    expect(await stored(env.connectionId)).toMatchObject({ noAck: true, denyDelete: true })
    await edit(page, 'Advanced Options')
    await expect(page.getByLabel('No Ack')).toBeChecked()
    await expect(page.getByLabel('Deny Delete')).toBeDisabled()
  })

  test('a subject somebody added meanwhile stays', async ({ page, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/config`))
    await edit(page)
    await page.getByRole('button', { name: '+ Add Subject' }).click()
    await page.getByRole('textbox', { name: 'Subject 2' }).fill('e2e.mine')
    await call('natscope.nats.management.v1.ManagementService', 'UpdateStream', {
      connectionId: env.connectionId, streamName: STREAM, subjects: { values: ['e2e.settings.>', 'e2e.theirs'] },
    })
    await expect(page.getByTestId('edit-notice')).toContainText('Subjects now holds what they changed', { timeout: 15_000 })
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await page.getByRole('button', { name: 'Confirm Changes' }).click()
    await expect.poll(async () => (await stored(env.connectionId)).subjects).toEqual(['e2e.settings.>', 'e2e.mine', 'e2e.theirs'])
  })

  test('a stream that keeps nothing says why', async ({ page, env }) => {
    await recreateStream(env.connectionId, OTHER, { subjects: ['e2e.other'], retention: 1 })
    await page.goto(env.at(`/streams/${OTHER}/messages`))
    await expect(page.getByTestId('stream-warning')).toContainText('no consumers')
  })
})
