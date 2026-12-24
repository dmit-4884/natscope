import type { Page } from '@playwright/test'
import { test, expect, downloadedText } from './fixtures'
import { call, createMapping, deleteConnectionsByPrefix, deleteMappingsByPrefix, findConnectionByName, mappingExists } from './api'

const WORKSPACE_URL = '/settings/workspace'
const TEST_PREFIX = 'e2e.ws.'

async function chooseFile(page: Page, content: unknown) {
  await page.getByTestId('workspace-file-input').setInputFiles({
    name: 'natscope-workspace.json',
    mimeType: 'application/json',
    buffer: Buffer.from(typeof content === 'string' ? content : JSON.stringify(content)),
  })
}

const workspaceFile = (sections: Record<string, unknown[]>) => ({
  version: 1,
  sections: Object.fromEntries(Object.entries(sections).map(([key, items]) => [key, { version: 1, items }])),
})

test.describe('Workspace export/import', () => {
  test.afterEach(async () => {
    await deleteMappingsByPrefix(TEST_PREFIX)
    await deleteConnectionsByPrefix(TEST_PREFIX)
  })

  test('export downloads selected sections and contains no secrets', async ({ page, env }) => {
    void env
    await page.goto(WORKSPACE_URL)
    await expect(page.getByTestId('export-sections')).toBeVisible()

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('workspace-export-btn').click(),
    ])
    const content = await downloadedText(download)
    const file = JSON.parse(content)

    expect(file.version).toBe(1)
    // Every registered section is present (all checkboxes default-checked).
    expect(Object.keys(file.sections).sort()).toEqual([
      'connections',
      'mappings',
      'proto_sources',
      'settings',
      'templates',
    ])

    // Hard security assertion: no credential field keys or encrypted blobs.
    for (const secret of ['"password"', '"token":', '"clientKey"', '"clientCert"', '"nkeySeed"', '"jwt"', '"credentials"', 'enc:v1']) {
      expect(content, `export must not contain ${secret}`).not.toContain(secret)
    }
  })

  test('import dry-run reports, then merge applies', async ({ page, env }) => {
    const pattern = `${TEST_PREFIX}${Date.now()}`
    await page.goto(WORKSPACE_URL)
    await chooseFile(page, workspaceFile({
      mappings: [
        { pattern, messageType: 'e2e.E2EMessage', sourceId: env.protoSourceId },
        { pattern: `${pattern}.lost`, messageType: 'e2e.E2EMessage', sourceName: 'e2e no such source' },
      ],
    }))

    // Dry-run preview shows one new mapping.
    const report = page.getByTestId('import-report-mappings')
    await expect(report).toBeVisible()
    await expect(report).toContainText(`New (1): ${pattern}`)
    await expect(report).toContainText(`Left out: ${pattern}.lost: its proto source "e2e no such source" is not here`)

    // Apply the merge.
    await page.getByTestId('workspace-import-btn').click()
    const outcome = page.getByTestId('import-outcome')
    await expect(outcome).toContainText('natscope-workspace.json was imported')
    await expect(outcome).toContainText(`Added (1): ${pattern}`)
    await expect(outcome).toContainText(`Left out: ${pattern}.lost`)

    // Backend now has the mapping.
    expect(await mappingExists(pattern)).toBe(true)
    expect(await mappingExists(`${pattern}.lost`)).toBe(false)
  })

  test('a replacement counts only for the reviewed strategy and sections', async ({ page, env }) => {
    const pattern = `${TEST_PREFIX}${Date.now()}`
    await createMapping(pattern, 'e2e.E2EMessage', env.protoSourceId)
    const imports: string[] = []
    page.on('request', (request) => {
      if (request.url().endsWith('/ImportWorkspace')) imports.push(request.url())
    })
    // The answer for Replace waits until the test has tried to click Apply.
    let answerReplace = () => {}
    const mayAnswer = new Promise<void>((resolve) => (answerReplace = resolve))
    let validations = 0
    await page.route('**/ValidateWorkspace', async (route) => {
      if (++validations === 2) await mayAnswer
      await route.continue()
    })

    await page.goto(WORKSPACE_URL)
    await page.getByTestId('workspace-file-input').setInputFiles({
      name: 'natscope-workspace.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ version: 1, sections: { mappings: { version: 1, items: [] } } })),
    })
    const apply = page.getByTestId('workspace-import-btn')
    await expect(page.getByTestId('import-report-mappings')).toBeVisible()

    await page.getByTestId('strategy-replace').click()
    await expect(apply).toBeDisabled()
    await expect(page.getByTestId('import-reports')).toHaveCount(0)
    answerReplace()
    await expect(page.getByTestId('import-report-mappings-deleted')).toBeVisible()

    await apply.click()
    await page.getByTestId('replace-confirm-input').fill('REPLACE')
    await expect(page.getByTestId('replace-confirm-btn')).toBeEnabled()
    await page.getByTestId('import-section-mappings').uncheck()
    await expect(page.getByTestId('replace-confirm')).toHaveCount(0)
    await expect(apply).toBeDisabled()

    expect(imports).toEqual([])
    expect(await mappingExists(pattern)).toBe(true)
  })

  test('the own export replaces nothing and keeps the stored passwords', async ({ page, env }) => {
    void env
    const name = `${TEST_PREFIX}secret`
    await call('natscope.nats.connections.v1.ConnectionsService', 'CreateConnection', {
      name, urls: ['nats://127.0.0.1:1'], auth: { method: 'AUTH_METHOD_USER_PASSWORD', username: 'ann', password: 'pw' },
    })
    const before = await findConnectionByName(name)

    await page.goto(WORKSPACE_URL)
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('workspace-export-btn').click()])
    const exported = JSON.parse(await downloadedText(download))
    await chooseFile(page, exported)
    await page.getByTestId('strategy-replace').check()
    await expect(page.getByText(/There is nothing to import/)).toBeVisible()
    await expect(page.getByTestId('workspace-import-btn')).toBeDisabled()

    const entry = exported.sections.connections.items.find((c: { name: string }) => c.name === name)
    entry.description = 'from the file'
    await chooseFile(page, { version: 1, sections: { connections: exported.sections.connections } })
    await page.getByTestId('strategy-replace').check()
    await expect(page.getByTestId('import-report-connections-changed')).toContainText(`(1): ${name}`)
    await page.getByTestId('workspace-import-btn').click()
    await expect(page.getByTestId('import-outcome')).toContainText('was imported')
    const after = await findConnectionByName(name)
    expect(after.id).toBe(before.id)
    expect(after).toMatchObject({ description: 'from the file', auth: { hasPassword: true } })
  })

  test('a lost answer leaves the outcome open and asks for the word again', async ({ page, env }) => {
    const pattern = `${TEST_PREFIX}${Date.now()}`
    await createMapping(`${pattern}.gone`, 'e2e.E2EMessage', env.protoSourceId)
    const mappings = await call<{ mappings: { pattern: string; messageType: string; sourceId: string }[] }>(
      'natscope.mappings.v1.MappingsService', 'ListMappings', { pageSize: 500 },
    )
    const kept = mappings.mappings.filter((m) => m.pattern !== `${pattern}.gone`)
      .map(({ pattern, messageType, sourceId }) => ({ pattern, messageType, sourceId }))
    const entry = { pattern, messageType: 'e2e.E2EMessage', sourceId: env.protoSourceId }
    await page.route('**/ImportWorkspace', async (route) => {
      await route.fetch()
      await route.abort()
    })

    await page.goto(WORKSPACE_URL)
    await chooseFile(page, workspaceFile({ mappings: [...kept, entry] }))
    await page.getByTestId('strategy-replace').check()
    await page.getByTestId('workspace-import-btn').click()
    await expect(page.getByTestId('replace-confirm-names')).toContainText(`${pattern}.gone`)
    await page.getByTestId('replace-confirm-input').fill('REPLACE')
    await page.getByTestId('replace-confirm-btn').click()

    await expect(page.getByTestId('import-outcome')).toContainText('the import may have gone through')
    await expect(page.getByTestId('replace-confirm')).toHaveCount(0)
    await expect(page.getByText(/There is nothing to import/)).toBeVisible()
    expect(await mappingExists(pattern)).toBe(true)
    expect(await mappingExists(`${pattern}.gone`)).toBe(false)
  })

  test('a file that cannot be imported says why', async ({ page, env }) => {
    void env
    await page.goto(WORKSPACE_URL)
    for (const [content, reason] of [
      ['this is not json {{{', 'not valid JSON'],
      ['{"a":1}', 'not a workspace file'],
      ['{"version":99,"sections":{}}', 'newer version of natscope'],
    ]) {
      await chooseFile(page, content)
      await expect(page.getByTestId('workspace-file-error')).toContainText(reason)
      await expect(page.getByTestId('import-reports')).toHaveCount(0)
    }

    await chooseFile(page, '{"version":1,"sections":{"connections":null,"templates":{"version":9,"items":[]}}}')
    await expect(page.getByTestId('import-report-connections')).toContainText('this section of the file is damaged')
    await expect(page.getByTestId('import-report-templates')).toContainText('update natscope to import it')
    await expect(page.getByTestId('workspace-import-btn')).toBeDisabled()
  })

  test('the file of the connections says which mappings have no source here', async ({ page, env }) => {
    const pattern = `${TEST_PREFIX}${Date.now()}`
    await page.goto('/settings/connections')
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'natscope-config.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        version: 2,
        connections: [],
        mappings: [
          { pattern, messageType: 'e2e.E2EMessage', sourceId: env.protoSourceId },
          { pattern: `${pattern}.lost`, messageType: 'e2e.E2EMessage', sourceId: 'elsewhere', sourceName: 'billing' },
        ],
      })),
    })
    const toasts = page.locator('[data-sonner-toast]')
    await expect(toasts.getByText('1 mapping added, 1 mapping left out')).toBeVisible()
    await expect(toasts.getByText(`the proto source is not here: ${pattern}.lost (billing)`)).toBeVisible()
    expect(await mappingExists(pattern)).toBe(true)
    expect(await mappingExists(`${pattern}.lost`)).toBe(false)
  })
})
