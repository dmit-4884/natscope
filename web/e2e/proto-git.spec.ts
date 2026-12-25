import { call, SVC } from './api'
import { test, expect } from './fixtures'
import { serveGitRepository } from './gitRepository'

const NAME = 'e2e-git-refs'

async function deleteByName() {
  const list = await call<{ sources?: Array<{ id: string; name: string }> }>(SVC.sources, 'ListSources', { pageSize: 500 })
  for (const s of list.sources ?? []) {
    if (s.name === NAME) await call(SVC.sources, 'DeleteSource', { id: s.id })
  }
}

const order = (fields: string) => ({ 'shop/order.proto': `syntax = "proto3";\npackage e2egit;\nmessage Order {\n${fields}}\n` })

test.describe('Proto source: git refs', () => {
  test.beforeEach(deleteByName)
  test.afterAll(deleteByName)

  test('picks a tag, switches to a branch and refreshes it', async ({ page, env }) => {
    void env
    const repository = await serveGitRepository()
    try {
      const tagged = repository.commit(order('  string id = 1;\n'), 'v1.2.2')
      const newer = repository.commit(order('  string id = 1;\n  string note = 2;\n'))
      await call(SVC.sources, 'CreateSource', { name: NAME, sourceType: 'SOURCE_TYPE_GIT', repository: repository.url })
      await page.goto('/settings/proto')
      const card = page.getByTestId('proto-source-card').filter({ hasText: NAME })

      await card.getByTestId('ref-change').click()
      await card.getByRole('button', { name: 'Tag or branch' }).click()
      await page.getByRole('option', { name: `v1.2.2 · tag · ${tagged}` }).click()
      await expect(card.getByTestId('build-ok')).toBeVisible()
      await expect(card.getByTestId('ref-badge')).toHaveText('v1.2.2')
      await expect(card.getByText('tag', { exact: true })).toBeVisible()

      await card.getByTestId('ref-change').click()
      await card.getByRole('button', { name: 'Tag or branch' }).click()
      await page.getByRole('option', { name: `main · branch · ${newer}` }).click()
      await expect(card.getByTestId('ref-badge')).toHaveText('main')
      await expect(card.getByText(newer)).toBeVisible()

      const newest = repository.commit(order('  string id = 1;\n  string note = 2;\n  int64 total = 3;\n'))
      await card.getByTestId('ref-refresh').click()
      await expect(card.getByText(newest)).toBeVisible()
      await expect(card.getByTestId('build-ok')).toBeVisible()
      await expect(card.getByText('branch', { exact: true })).toBeVisible()
    } finally {
      repository.close()
    }
  })
})
