import type { Page } from '@playwright/test'
import { call, deleteConnectionsByPrefix, deleteStream, ensureReadOnlyCopy, publishRaw, recreateStream } from './api'
import { pageOf, test, expect, PLAIN_SUBJECT, STREAM } from './fixtures'

const OTHER = 'e2e-address'

const updateConnection = (id: string, change: object) =>
  call('natscope.nats.connections.v1.ConnectionsService', 'UpdateConnection', { id, ...change })

/** The page takes the shortcut of the system the browser claims to run on. */
async function openPalette(page: Page) {
  const mac = await page.evaluate(() => /mac/i.test(navigator.userAgent))
  await page.keyboard.press(mac ? 'Meta+k' : 'Control+k')
}

const banner = (page: Page) => page.getByRole('banner')

test.describe('the connection in the address', () => {
  let otherId = ''

  test.beforeEach(async ({ env }) => {
    otherId = await ensureReadOnlyCopy(env.connectionId, OTHER)
  })
  test.afterEach(async () => {
    await deleteConnectionsByPrefix(OTHER)
  })

  test('each tab keeps its connection across a reload and in new tabs, and names it in its title', async ({ page, context, env }) => {
    await page.goto(env.at(`/streams/${STREAM}/publish`))
    await expect(page).toHaveTitle(`${STREAM} · Publish · local · Natscope`)
    const other = await context.newPage()
    await other.goto(pageOf(otherId, `/streams/${STREAM}/messages`))
    await expect(other).toHaveTitle(`${STREAM} · Messages · ${OTHER} [PROD] · Natscope`)

    await page.reload()
    await expect(page).toHaveTitle(/ · local · /)
    await expect(banner(page).getByText('PROD')).toHaveCount(0)

    const popup = context.waitForEvent('page')
    await page.getByRole('navigation', { name: 'Streams navigation' }).getByRole('link', { name: STREAM, exact: true }).click({ modifiers: ['ControlOrMeta'] })
    await expect(await popup).toHaveTitle(/ · local · /)
  })

  test('the connection on screen can be chosen without losing the page', async ({ page, env }) => {
    await page.goto(env.at('/request'))
    await page.getByLabel('Subject', { exact: true }).fill('svc.echo')
    await banner(page).getByRole('button', { name: /nats:\/\// }).click()
    await banner(page).getByRole('link', { name: /connection local\b/ }).click()

    await expect(page).toHaveURL(/\/request$/)
    await expect(page.getByLabel('Subject', { exact: true })).toHaveValue('svc.echo')
  })

  test('drafts wait on their connection', async ({ page, env }) => {
    await page.goto(env.at('/request'))
    await page.getByLabel('Subject', { exact: true }).fill('svc.local')
    await banner(page).getByRole('button', { name: /nats:\/\// }).click()
    await banner(page).getByRole('link', { name: new RegExp(`connection ${OTHER}`) }).click()
    await expect(page).toHaveURL(pageOf(otherId, '/streams'))

    await page.goBack()
    await expect(page.getByLabel('Subject', { exact: true })).toHaveValue('svc.local')
  })

  test('a link to an unknown connection opens its page on the chosen one', async ({ page, env }) => {
    await page.goto(pageOf('00000000-0000-4000-8000-000000000000', `/streams/${STREAM}/config`))
    await expect(page.getByRole('heading', { name: 'Connection not found' })).toBeVisible()

    await page.getByRole('main').getByRole('button', { name: /connection local\b/ }).click()
    await expect(page).toHaveURL(env.at(`/streams/${STREAM}/config`))
  })

  test('an edit in another tab shows up at once, a new name leaves the live view running', async ({ page, context, env }) => {
    const live = 'E2E_RENAME'
    await recreateStream(env.connectionId, live, { subjects: ['e2e.rename'] })
    await page.goto(pageOf(otherId, `/streams/${live}/messages`))
    await page.getByRole('button', { name: /Realtime/ }).click()
    await expect(page.getByRole('button', { name: /Realtime/ }).getByText('Connected')).toBeAttached()

    const settings = await context.newPage()
    await settings.goto(`/settings/connections/${otherId}/edit`)
    await settings.getByLabel('Name', { exact: true }).fill(`${OTHER}-renamed`)
    await settings.getByLabel('Label', { exact: true }).fill('STAGE')
    await settings.getByRole('button', { name: /save/i }).first().click()

    await expect(banner(page).getByText(`${OTHER}-renamed`)).toBeVisible({ timeout: 2_000 })
    await expect(banner(page).getByText('STAGE')).toBeVisible()
    await expect(page.getByText(/closed or replaced|Reconnecting/)).toHaveCount(0)
    await publishRaw(env.connectionId, 'e2e.rename', 'e2e.rename', '{"after":"rename"}')
    await expect(page.locator('[role="row"]').filter({ hasText: 'e2e.rename' })).toHaveCount(1)
    await deleteStream(env.connectionId, live)
  })

  test('a new server address leaves the live view running, with its filter and its messages', async ({ page, context, env }) => {
    const live = 'E2E_MOVED'
    await recreateStream(env.connectionId, live, { subjects: ['e2e.moved.*'] })
    const publish = (subject: string) => publishRaw(env.connectionId, `e2e.moved.${subject}`, 'e2e.moved.*', '{}')
    await page.goto(pageOf(otherId, `/streams/${live}/messages`))
    await page.getByRole('button', { name: /Realtime/ }).click()
    await expect(page.getByRole('button', { name: 'Connected Realtime' })).toBeVisible()
    await publish('before')
    const rows = page.getByTestId('message-rows').getByRole('row')
    await expect(rows).toHaveCount(1)

    const settings = await context.newPage()
    await settings.goto(`/settings/connections/${otherId}/edit`)
    const url = settings.getByLabel('Server URL 1')
    await expect(url).toHaveValue(/localhost/)
    await url.fill((await url.inputValue()).replace('localhost', '127.0.0.1'))
    await settings.getByRole('button', { name: /save/i }).first().click()
    await expect(banner(page).getByText('127.0.0.1')).toBeVisible()
    await publish('after')

    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText('e2e.moved.after')
    await expect(page.getByTestId('feed-gap')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Connected Realtime' })).toBeVisible()
    await deleteStream(env.connectionId, live)
  })

  test('a connection deleted in another tab leaves its page with the reason and the way on', async ({ page, context, env }) => {
    await updateConnection(otherId, { readOnly: false })
    await page.goto(pageOf(otherId, `/streams/${STREAM}/publish`))
    await page.locator('#main-content button', { hasText: 'Select Subject Pattern' }).click()
    await page.getByRole('option', { name: PLAIN_SUBJECT, exact: true }).click()
    await page.locator('#main-content .cm-content').fill('{"typed":"here"}')

    const settings = await context.newPage()
    await settings.goto('/settings/connections')
    await settings.getByRole('button', { name: `Delete ${OTHER}` }).click()
    await settings.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()

    await expect(page.getByRole('heading', { name: `Connection "${OTHER}" was deleted` })).toBeVisible({ timeout: 2_000 })
    await expect(page.getByRole('main').getByRole('button', { name: new RegExp(OTHER) })).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Unsent messages' })).toContainText('{"typed":"here"}')
    expect(await page.evaluate((id) => Object.keys(localStorage).filter((key) => key.includes(id)), otherId)).toEqual([])
    await page.getByRole('main').getByRole('button', { name: /connection local\b/ }).click()
    await expect(page).toHaveURL(env.at(`/streams/${STREAM}/publish`))
  })

  test('a destructive dialog names the connection', async ({ page, env }) => {
    await updateConnection(otherId, { readOnly: false })
    await page.goto(pageOf(otherId, `/streams/${STREAM}/config`))
    await page.getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByRole('dialog').getByTestId('connection-target')).toContainText(OTHER)
    await expect(page.getByRole('dialog').getByTestId('connection-target')).toContainText('PROD')
    await expect(page.getByRole('dialog').getByTestId('connection-target')).toContainText(env.connectionUrl)
  })

  test('the settings lead back to the page they were opened from', async ({ page, env }) => {
    const home = env.at(`/streams/${STREAM}/config`)
    await page.goto(home)
    await banner(page).getByRole('link', { name: 'Settings' }).click()
    await page.getByRole('link', { name: 'Mappings' }).click()
    await page.getByRole('button', { name: 'Close settings' }).click()
    await expect(page).toHaveURL(home)

    await banner(page).getByRole('link', { name: 'Settings' }).click()
    await page.reload()
    await banner(page).getByRole('button', { name: /nats:\/\// }).click()
    await banner(page).getByRole('link', { name: /connection local\b/ }).click()
    await expect(page).toHaveURL(home)
  })

  test('the settings and the way home stay on the connection of the tab, whatever another tab uses', async ({ page, context, env }) => {
    await page.goto(env.at('/streams'))
    await expect(banner(page).getByText('local', { exact: true })).toBeVisible()
    const other = await context.newPage()
    await other.goto(pageOf(otherId, '/streams'))
    await expect(banner(other).getByText(OTHER)).toBeVisible()

    const popup = context.waitForEvent('page')
    await banner(page).getByRole('link', { name: 'Settings' }).click({ modifiers: ['ControlOrMeta'] })
    const settings = await popup
    await expect(banner(settings).getByText('local', { exact: true })).toBeVisible()
    await settings.getByRole('button', { name: 'Close settings' }).click()
    await expect(settings).toHaveURL(env.at('/streams'))

    await page.goto(env.at(`/streams/${STREAM}/mesages`))
    await page.getByRole('link', { name: 'Go Home' }).click()
    await expect(page).toHaveURL(env.at('/streams'))
  })

  test('the palette finds streams from the settings and disconnects to the list', async ({ page, env }) => {
    await page.goto(env.at('/streams'))
    await expect(banner(page).getByText('local', { exact: true })).toBeVisible()
    await page.goto(env.at('/settings/preferences'))
    await expect(page.getByRole('heading', { name: 'Preferences', level: 1 })).toBeVisible()
    await openPalette(page)
    await page.getByRole('combobox', { name: 'Command Palette' }).fill(STREAM)
    await page.getByRole('option', { name: `Stream: ${STREAM}` }).click()
    await expect(page).toHaveURL(env.at(`/streams/${STREAM}/messages`))

    await expect(page.getByTestId('stream-tabs')).toBeVisible()
    await openPalette(page)
    await page.getByRole('option', { name: 'Disconnect' }).click()
    await expect(page.getByRole('heading', { name: 'Saved Connections' })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Saved Connections' })).toBeVisible()
  })

  test('the application opens in a browser that keeps no site data', async ({ page, env }) => {
    await page.addInitScript(() => {
      for (const name of ['localStorage', 'sessionStorage']) {
        Object.defineProperty(window, name, {
          get() {
            throw new DOMException('Access is denied', 'SecurityError')
          },
        })
      }
    })
    await page.goto(env.at(`/streams/${STREAM}/publish`))
    await page.locator('#main-content button', { hasText: 'Select Subject Pattern' }).click()
    await page.getByRole('option', { name: PLAIN_SUBJECT, exact: true }).click()
    await page.locator('#main-content .cm-content').fill('{"a":1}')
    await expect(page.getByTestId('draft-not-kept')).toBeVisible()
  })
})
