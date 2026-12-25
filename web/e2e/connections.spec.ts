import { call, deleteConnectionsByPrefix, findConnectionByName } from './api'
import { test, expect, pageOf, STREAM } from './fixtures'

test.describe('Connections management (Settings > Connections)', () => {
  test('list shows the seeded "local" connection with ping/edit/delete controls', async ({ page, env }) => {
    void env
    await page.goto('/settings/connections')
    const card = page.getByText('local', { exact: true }).first()
    await expect(card).toBeVisible()
    await expect(page.getByRole('button', { name: 'Ping local' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Edit local' })).toBeVisible()
  })

  test('create: an empty form asks for a server', async ({ page, env }) => {
    void env
    await page.goto('/settings/connections/new')
    await page.getByRole('button', { name: 'Create connection' }).click()
    await expect(page.getByText('Add at least one server URL')).toBeVisible()
  })

  test('create: duplicate name is rejected by the backend unique constraint', async ({ page, env }) => {
    void env
    await page.goto('/settings/connections/new')
    await page.getByLabel('Name').fill('local')
    await page.getByLabel('Server URL 1').fill('nats://127.0.0.1:4300')
    await page.getByRole('button', { name: 'Create connection' }).click()
    // Backend ErrConnectionNameAlreadyInUse (or similar) surfaces as an inline error.
    await expect(page.locator('text=/already|in use|exists/i')).toBeVisible({ timeout: 10_000 })
  })

  test('create: valid connection is saved and listed, then cleaned up', async ({ page, env }) => {
    void env
    const name = `e2e-created-${Date.now()}`
    await page.goto('/settings/connections/new')
    await page.getByLabel('Name').fill(name)
    await page.getByLabel('Server URL 1').fill('nats://127.0.0.1:4300')
    await page.getByRole('button', { name: 'Create connection' }).click()
    await expect(page).toHaveURL(/\/settings\/connections$/)
    await expect(page.getByText(name, { exact: true })).toBeVisible()

    // Cleanup: delete it via the UI so repeated runs don't accumulate connections.
    await page.getByRole('button', { name: `Delete ${name}` }).click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(page.getByText(name, { exact: true })).toHaveCount(0)
  })

  test('create: a chosen login without its value is not saved as no login', async ({ page }) => {
    await page.goto('/settings/connections/new')
    await page.getByLabel('Server URL 1').fill('nats://127.0.0.1:4300')
    await page.getByRole('button', { name: 'NKey' }).click()
    await page.getByRole('button', { name: 'Create connection' }).click()
    await expect(page.getByText('Paste the seed or upload the .nk file, or choose None')).toBeVisible()
    await expect(page).toHaveURL(/\/settings\/connections\/new$/)
  })

  test('test: the form of a saved connection is tested as typed, and its password stays with its servers', async ({ page, env }) => {
    const name = `e2e-typed-${Date.now()}`
    const service = 'natscope.nats.connections.v1.ConnectionsService'
    const { connection } = await call<{ connection: { id: string } }>(service, 'CreateConnection', {
      name,
      urls: ['nats://127.0.0.1:4'],
      auth: { method: 'AUTH_METHOD_USER_PASSWORD', username: 'ann', password: 'stored' },
    })
    try {
      await page.goto(`/settings/connections/${connection.id}/edit`)
      await page.getByLabel('Server URL 1').fill(env.connectionUrl)
      await page.getByRole('button', { name: 'Test' }).click()
      await expect(page.getByRole('alert')).toContainText('stored credentials go to the saved servers only')

      await page.getByRole('button', { name: 'None' }).click()
      await page.getByRole('button', { name: 'Test' }).click()
      await expect(page.getByText('Success')).toBeVisible()
    } finally {
      await deleteConnectionsByPrefix(name)
    }
  })

  test('edit: a new address asks for the stored password before it is saved', async ({ page, env }) => {
    const name = `e2e-moved-${Date.now()}`
    const service = 'natscope.nats.connections.v1.ConnectionsService'
    const { connection } = await call<{ connection: { id: string } }>(service, 'CreateConnection', {
      name,
      urls: ['nats://127.0.0.1:4'],
      auth: { method: 'AUTH_METHOD_USER_PASSWORD', username: 'ann', password: 'stored' },
    })
    try {
      await page.goto(`/settings/connections/${connection.id}/edit`)
      const save = page.getByRole('button', { name: 'Save changes' })
      await page.getByLabel('Server URL 1').fill(env.connectionUrl)
      await expect(page.getByTestId('secret-moved')).toContainText('Enter it again to use')
      await expect(page.getByText('Enter the password again to save another server')).toBeVisible()
      await expect(save).toBeDisabled()

      await page.getByLabel('Server URL 1').fill('nats://127.0.0.1:4')
      await expect(page.getByTestId('secret-moved')).toBeHidden()

      await page.getByLabel('Server URL 1').fill(env.connectionUrl)
      await page.getByLabel('Password', { exact: true }).fill('typed')
      await save.click()
      await expect(page).toHaveURL(/\/settings\/connections$/)
      expect((await findConnectionByName(name)).urls).toEqual([env.connectionUrl])
    } finally {
      await deleteConnectionsByPrefix(name)
    }
  })

  test('edit: another connect timeout leaves the unsaved edit of a stream alone', async ({ page, env }) => {
    const name = `e2e-timeout-${Date.now()}`
    const service = 'natscope.nats.connections.v1.ConnectionsService'
    const { connection } = await call<{ connection: { id: string } }>(service, 'CreateConnection', { name, urls: [env.connectionUrl] })
    try {
      const config = pageOf(connection.id, `/streams/${STREAM}/config`)
      await page.goto(config)
      await page.getByRole('button', { name: 'Edit' }).first().click()
      await page.getByLabel('Description').fill('typed and not saved')

      await page.goto(pageOf(connection.id, `/settings/connections/${connection.id}/edit`))
      await page.getByLabel('Connect timeout').fill('21s')
      await page.getByRole('button', { name: 'Save changes' }).click()
      await expect(page).toHaveURL(/\/settings\/connections$/)

      await page.goto(config)
      await expect(page.getByLabel('Description')).toHaveValue('typed and not saved')
    } finally {
      await deleteConnectionsByPrefix(name)
    }
  })

  test('delete: the connection the settings were opened from is gone from the header at once', async ({ page, env }) => {
    const name = `e2e-open-${Date.now()}`
    const service = 'natscope.nats.connections.v1.ConnectionsService'
    const { connection } = await call<{ connection: { id: string } }>(service, 'CreateConnection', { name, urls: [env.connectionUrl] })
    await page.goto(pageOf(connection.id, '/settings/connections'))
    await expect(page.getByRole('banner')).toContainText(name)
    await page.getByRole('button', { name: `Delete ${name}` }).click()
    await expect(page.getByRole('dialog')).toContainText('It is the one this tab works with')
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()

    await expect(page).toHaveURL(/^[^/]*\/\/[^/]+\/settings\/connections$/)
    await expect(page.getByRole('banner')).not.toContainText(name, { timeout: 1_000 })
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
  })

  test('edit: saves only what changed, an emptied description included', async ({ page, env }) => {
    const name = `e2e-edit-${Date.now()}`
    const service = 'natscope.nats.connections.v1.ConnectionsService'
    const { connection } = await call<{ connection: { id: string } }>(service, 'CreateConnection', {
      name,
      description: 'to be cleared',
      urls: [env.connectionUrl],
    })
    try {
      await page.goto(`/settings/connections/${connection.id}/edit`)
      const description = page.getByRole('textbox').filter({ hasText: 'to be cleared' }).or(page.locator('input[value="to be cleared"]'))
      await expect(description).toBeVisible()
      // Somebody else moves the connection to another server while the form is open.
      await call(service, 'UpdateConnection', { id: connection.id, urls: ['nats://127.0.0.1:4300'] })

      await description.fill('')
      await page.getByRole('button', { name: 'Save changes' }).click()
      await expect(page).toHaveURL(/\/settings\/connections$/)

      const saved = (await findConnectionByName(name)) as { urls: string[]; description?: string }
      expect(saved.description ?? '').toBe('')
      expect(saved.urls).toEqual(['nats://127.0.0.1:4300'])
    } finally {
      await deleteConnectionsByPrefix(name)
    }
  })

  test('test connection: success against the connected NATS server', async ({ page, env }) => {
    await page.goto('/settings/connections/new')
    await page.getByLabel('Name').fill(`e2e-test-ok-${Date.now()}`)
    await page.getByLabel('Server URL 1').fill(env.connectionUrl)
    await page.getByRole('button', { name: 'Test', exact: true }).click()
    await expect(page.getByText('Success')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByText('enabled', { exact: true })).toBeVisible()
  })

  test('test connection: failure against an unreachable port shows an error', async ({ page, env }) => {
    void env
    await page.goto('/settings/connections/new')
    await page.getByLabel('Name').fill(`e2e-test-fail-${Date.now()}`)
    await page.getByLabel('Server URL 1').fill('nats://127.0.0.1:1')
    await page.getByRole('button', { name: 'Test', exact: true }).click()
    await expect(page.getByText('Failed:')).toBeVisible({ timeout: 15_000 })
  })

  test('edit: change description and save, list reflects the change', async ({ page, env }) => {
    void env
    const name = `e2e-edit-${Date.now()}`
    // Seed via the UI so the edit target is guaranteed to exist and be cleaned up.
    await page.goto('/settings/connections/new')
    await page.getByLabel('Name').fill(name)
    await page.getByLabel('Server URL 1').fill('nats://127.0.0.1:4300')
    await page.getByRole('button', { name: 'Create connection' }).click()
    await expect(page.getByText(name, { exact: true })).toBeVisible()

    await page.getByRole('button', { name: `Edit ${name}` }).click()
    await expect(page).toHaveURL(/\/settings\/connections\/.+\/edit$/)
    await page.getByLabel('Description (optional)').fill('edited via e2e')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page).toHaveURL(/\/settings\/connections$/)
    await expect(page.getByText('edited via e2e')).toBeVisible()

    // Cleanup.
    await page.getByRole('button', { name: `Delete ${name}` }).click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(page.getByText(name, { exact: true })).toHaveCount(0)
  })

  test('delete: confirm dialog cancel keeps the connection', async ({ page, env }) => {
    void env
    const name = `e2e-cancel-delete-${Date.now()}`
    await page.goto('/settings/connections/new')
    await page.getByLabel('Name').fill(name)
    await page.getByLabel('Server URL 1').fill('nats://127.0.0.1:4300')
    await page.getByRole('button', { name: 'Create connection' }).click()
    await expect(page.getByText(name, { exact: true })).toBeVisible()

    await page.getByRole('button', { name: `Delete ${name}` }).click()
    await expect(page.getByText('Delete connection')).toBeVisible()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(page.getByText(name, { exact: true })).toBeVisible()

    // Cleanup.
    await page.getByRole('button', { name: `Delete ${name}` }).click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
  })

  test('a saved password stays when the form is saved with the field blank', async ({ page, env }) => {
    void env
    const name = `e2e-secret-${Date.now()}`
    await page.goto('/settings/connections/new')
    await page.getByLabel('Name').fill(name)
    await page.getByLabel('Server URL 1').fill('nats://127.0.0.1:4300')
    await page.getByRole('button', { name: 'User/Pass' }).click()
    await page.getByLabel('Username').fill('app')
    await page.getByLabel('Password', { exact: true }).fill('s3cret')
    await page.getByRole('button', { name: 'Create connection' }).click()
    await expect(page.getByText(name)).toBeVisible()

    await page.getByRole('button', { name: `Edit ${name}` }).click()
    await expect(page.getByLabel('Password', { exact: true })).toHaveValue('')
    await page.getByLabel('Description').fill('edited')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('edited')).toBeVisible()

    expect((await findConnectionByName(name)).auth).toMatchObject({ username: 'app', hasPassword: true })
    await deleteConnectionsByPrefix(name)
  })

  test('one field takes several servers, as nats.go does', async ({ page, env }) => {
    const name = `e2e-servers-${Date.now()}`
    await page.goto('/settings/connections/new')
    await page.getByLabel('Name').fill(name)
    await page.getByLabel('Server URL 1').fill(`${env.connectionUrl}, tls://[::1]:4443`)
    await page.getByRole('button', { name: 'Add server' }).click()
    await page.getByLabel('Server URL 2', { exact: true }).fill('wss://nats.example:443')
    await page.getByRole('button', { name: 'Create connection' }).click()
    await expect(page.getByText(name)).toBeVisible()

    expect((await findConnectionByName(name)).urls).toEqual([env.connectionUrl, 'tls://[::1]:4443', 'wss://nats.example:443'])
    await deleteConnectionsByPrefix(name)
  })
})
