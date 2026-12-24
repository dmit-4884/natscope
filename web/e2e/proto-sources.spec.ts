import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from './fixtures'
import { call } from './api'

const SOURCES = 'natscope.proto.sources.v1.SourcesService'
const MAPPINGS = 'natscope.mappings.v1.MappingsService'
const NAME = 'e2e-watched'
const PATTERN = 'e2e.watched.>'
const schema = (type: string) => `syntax = "proto3";\npackage e2e.watched;\nmessage ${type} {\n  // Whoever sent it.\n  string sender = 1;\n}\n`

async function removeSource() {
  const { sources } = await call<{ sources?: Array<{ id: string; name: string }> }>(SOURCES, 'ListSources', { pageSize: 500 })
  const { mappings } = await call<{ mappings?: Array<{ id: string; pattern: string }> }>(MAPPINGS, 'ListMappings', { pageSize: 500 })
  for (const m of mappings ?? []) if (m.pattern.includes('e2e.watched')) await call(MAPPINGS, 'DeleteMapping', { id: m.id })
  for (const s of sources ?? []) if (s.name === NAME) await call(SOURCES, 'DeleteSource', { id: s.id })
}

test.describe('a watched proto source', () => {
  let dir = ''
  let sourceId = ''

  test.beforeEach(async () => {
    await removeSource()
    dir = mkdtempSync(join(tmpdir(), 'natscope-e2e-'))
    writeFileSync(join(dir, 'note.proto'), schema('Note'))
    const { source } = await call<{ source: { id: string } }>(SOURCES, 'CreateSource', {
      name: NAME, sourceType: 'SOURCE_TYPE_LOCAL', localPath: dir, watcherEnabled: true,
    })
    sourceId = source.id
    await call(MAPPINGS, 'CreateMapping', { pattern: PATTERN, messageType: 'e2e.watched.Note', sourceId })
  })
  test.afterEach(async () => {
    await removeSource()
    rmSync(dir, { recursive: true, force: true })
  })

  test('an open mappings page follows a schema edited on disk', async ({ page, env }) => {
    void env
    await page.goto('/settings/mappings')
    const row = page.locator('tr').filter({ hasText: PATTERN })
    await expect(row.getByText('Ready')).toBeVisible()

    writeFileSync(join(dir, 'note.proto'), schema('Letter'))
    await expect(row.getByText('Type missing')).toBeVisible({ timeout: 10_000 })
    await row.getByText('Type missing').hover()
    await expect(page.getByRole('tooltip')).toContainText(`"${NAME}" has no message type e2e.watched.Note`)

    writeFileSync(join(dir, 'note.proto'), schema('Note'))
    await expect(row.getByText('Ready')).toBeVisible({ timeout: 10_000 })
  })

  test('the card tells of a directory that is gone and of its return', async ({ page, env }) => {
    void env
    await page.goto('/settings/proto')
    const card = page.getByTestId('proto-source-card').filter({ hasText: NAME })
    await expect(card.getByTestId('watch-state')).toHaveText('watching')

    renameSync(dir, `${dir}-moved`)
    await expect(card.getByTestId('watch-state')).toHaveText('not watching', { timeout: 10_000 })
    await expect(card.getByTestId('build-failed')).toContainText(`there is no directory ${dir}`)

    renameSync(`${dir}-moved`, dir)
    await expect(card.getByTestId('watch-state')).toHaveText('watching', { timeout: 15_000 })
    await expect(card.getByTestId('build-failed')).toHaveCount(0)
  })

  test('a type is found by the comment of its field, and a deletion names the mappings', async ({ page, env }) => {
    void env
    await page.goto('/settings/proto')
    await page.getByTestId('schema-browser').getByRole('textbox').fill('whoever sent')
    await expect(page.getByTestId('schema-match')).toHaveText('sender: Whoever sent it.')

    await page.getByRole('button', { name: `Delete source ${NAME}` }).click()
    await expect(page.getByRole('dialog')).toContainText('1 mapping uses it')
    await expect(page.getByRole('dialog')).toContainText(PATTERN)
  })

  test('the form of a mapping keeps the list in sight and asks before it drops the input', async ({ page, env }) => {
    void env
    await page.setViewportSize({ width: 1440, height: 700 })
    await page.goto('/settings/mappings')
    await page.getByRole('button', { name: `Edit mapping ${PATTERN}` }).click()
    const form = page.getByTestId('mapping-form')
    await form.getByLabel('Subject pattern').fill('$KV.e2e.watched.>')
    await page.locator('tr').filter({ hasText: PATTERN }).scrollIntoViewIfNeeded()
    await expect(page.locator('tr').filter({ hasText: PATTERN })).toBeInViewport()

    await page.getByRole('link', { name: 'Templates' }).first().click()
    await expect(page.getByRole('dialog')).toContainText('Discard unsaved changes')
    await page.getByRole('button', { name: 'Keep editing' }).click()
    await form.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.locator('tr').filter({ hasText: '$KV.e2e.watched.>' })).toBeVisible()
  })
})
