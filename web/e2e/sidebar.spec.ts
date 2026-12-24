import type { Page } from '@playwright/test'
import { call, ensureStream } from './api'
import { test, expect, STREAM } from './fixtures'

function streamsNav(page: Page) {
  return page.getByRole('navigation', { name: 'Streams navigation' })
}

test.describe('sidebar stream list', () => {
  test('filters streams by name', async ({ page, env }) => {
    await page.goto(env.at('/streams'))
    const nav = streamsNav(page)

    await nav.getByRole('textbox', { name: 'Filter streams' }).fill(STREAM.toLowerCase())

    await expect(nav.getByRole('link', { name: STREAM, exact: true })).toBeVisible()
    await nav.getByRole('textbox', { name: 'Filter streams' }).fill('no-such-stream-anywhere')
    await expect(nav.getByText('No streams match “no-such-stream-anywhere”')).toBeVisible()
  })

  test('a pinned stream stays on top across reloads', async ({ page, env }) => {
    await page.goto(env.at('/streams'))
    const nav = streamsNav(page)
    const pinned = nav.getByRole('list', { name: 'Pinned streams' })

    await nav.getByRole('textbox', { name: 'Filter streams' }).fill(STREAM)
    await nav.getByRole('button', { name: `Pin ${STREAM}` }).click()
    await expect(pinned.getByRole('link', { name: STREAM, exact: true })).toBeVisible()

    await page.reload()
    await expect(pinned.getByRole('link', { name: STREAM, exact: true })).toBeVisible()

    await nav.getByRole('button', { name: `Unpin ${STREAM}` }).click()
    await expect(pinned.getByRole('link', { name: STREAM, exact: true })).toHaveCount(0)
  })

  test('a stream moved with the keyboard keeps its place across reloads', async ({ page, env }) => {
    const [first, second] = ['0_E2E_ORDER_A', '0_E2E_ORDER_B']
    await ensureStream(env.connectionId, first, ['e2eorder.a'], -1)
    await ensureStream(env.connectionId, second, ['e2eorder.b'], -1)
    await page.goto(env.at('/streams'))
    const streams = streamsNav(page).getByRole('list', { name: 'Streams', exact: true }).getByRole('link')
    await expect(streams.first()).toHaveAccessibleName(new RegExp(first))

    await streams.first().press('Alt+ArrowDown')
    await expect(streams.first()).toHaveAccessibleName(new RegExp(second))
    await expect(streams.nth(1)).toBeFocused()
    await page.reload()
    await expect(streams.first()).toHaveAccessibleName(new RegExp(second))
    await expect(streams.nth(1)).toHaveAccessibleName(new RegExp(first))

    await page.getByRole('button', { name: 'Stream list options' }).click()
    await page.getByRole('menuitem', { name: /A–Z/ }).click()
    await expect(streams.first()).toHaveAccessibleName(new RegExp(first))
    for (const streamName of [first, second]) {
      await call('natscope.nats.management.v1.ManagementService', 'DeleteStream', { connectionId: env.connectionId, streamName })
    }
  })
})
