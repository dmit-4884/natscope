import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as mappingsApi from '@/api/mappings'
import * as sourcesApi from '@/api/protoSources'
import { fireEvent, render, screen, waitFor } from '@/test/utils'
import ProtoSourceCard from './ProtoSourceCard'

vi.mock('@/api/mappings', async (importOriginal) => ({ ...(await importOriginal<typeof mappingsApi>()), listMappings: vi.fn() }))
vi.mock('@/api/protoSources', async (importOriginal) => ({ ...(await importOriginal<typeof sourcesApi>()), deleteProtoSource: vi.fn() }))

const LOCAL: sourcesApi.ProtoSource = {
  id: 's1', name: 'acme', sourceType: 'local', repository: '', localPath: '/srv/proto', watcherEnabled: true, enabled: true, created_at: 0,
}
const GIT: sourcesApi.ProtoSource = {
  ...LOCAL, sourceType: 'git', repository: 'https://example.com/shop.git', localPath: undefined, watcherEnabled: false,
  selectedRef: { name: 'main', kind: 'branch', revision: 'a'.repeat(40) },
  activeSchema: { revision: 'a', fingerprint: 'f', compiledAt: 0, messageCount: 2, active: true },
}
const failed = (error: string, diagnostics: sourcesApi.CompileDiagnostic[] = []) =>
  ({ at: 0, ok: false, error, messageCount: 0, fileCount: 0, diagnostics, roots: [], rootsOrigin: '' }) as const

const mapping = (pattern: string, over = {}) => ({ id: pattern, pattern, messageType: 'shop.Order', sourceId: 's1', createdAt: 0, updatedAt: 0, ...over })

function renderCard(source: sourcesApi.ProtoSource) {
  render(<ProtoSourceCard source={source} onEdit={vi.fn()} />)
}

describe('ProtoSourceCard', () => {
  beforeEach(() => vi.mocked(mappingsApi.listMappings).mockResolvedValue({ items: [], total: 0 }))

  it('says that a directory is not watched although the watcher is on', () => {
    renderCard({ ...LOCAL, watchProblem: 'too many files' })
    expect(screen.getByTestId('watch-state')).toHaveTextContent('not watching')
    expect(screen.queryByText('Watching')).not.toBeInTheDocument()
    expect(screen.getByTestId('watch-problem')).toHaveTextContent('too many files')
  })

  it.each([
    ['a local', LOCAL, 'there is no directory /srv/proto'],
    ['a git', GIT, 'the version "broken" was not loaded'],
  ])('keeps showing why the last build of %s source failed', (_name, source, reason) => {
    renderCard({ ...source, lastCompile: { ...failed(reason), diagnostics: [], roots: [] } })
    expect(screen.getByTestId('build-failed')).toHaveTextContent(`The last build failed`)
    expect(screen.getByTestId('build-failed')).toHaveTextContent(reason)
  })

  it('says a compile error once', () => {
    const error = { severity: 'error' as const, file: 'a.proto', line: 1, column: 2, message: 'syntax error' }
    renderCard({ ...LOCAL, lastCompile: { ...failed('a.proto: syntax error'), diagnostics: [error], roots: [] } })
    expect(screen.getAllByText(/syntax error/)).toHaveLength(1)
  })

  it('shows a build somebody else asked for', () => {
    renderCard({ ...GIT, building: true })
    expect(screen.getByText('Fetching and compiling…')).toBeInTheDocument()
    expect(screen.getByTestId('ref-refresh')).toHaveAttribute('aria-disabled', 'true')
  })

  it('asks for a lost token', () => {
    renderCard({ ...GIT, secretsMissing: true })
    expect(screen.getByText(/access token of this source is lost/)).toBeInTheDocument()
  })

  it('tells what a deletion breaks', async () => {
    vi.mocked(mappingsApi.listMappings).mockResolvedValue({
      total: 3,
      items: [mapping('orders.>', { pinnedFingerprint: 'f' }), mapping('refunds.>'), mapping('others.>', { sourceId: 's2' })] as mappingsApi.MappingItem[],
    })
    renderCard(GIT)
    fireEvent.click(screen.getByRole('button', { name: 'Delete source acme' }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(dialog).toHaveTextContent('2 mappings use it'))
    expect(dialog).toHaveTextContent('also the one a mapping is pinned to')
    expect(dialog).toHaveTextContent('orders.>')
    expect(dialog).not.toHaveTextContent('others.>')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(sourcesApi.deleteProtoSource).toHaveBeenCalledWith('s1'))
  })
})
