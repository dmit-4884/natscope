import { useState } from 'react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import { toast } from '@/utils/toast'
import { mapWithLimit } from '@/utils/async'
import { plural } from '@/utils/plural'
import { getErrorMessage, stripErrorCodePrefix } from '@/api/errors'
import {
  Button,
  DestructiveConfirm,
  EmptyState,
  QueryErrorState,
  RefreshIcon,
  PlusIcon,
  SkeletonRows,
  UploadIcon,
  DownloadIcon,
  BoltIcon,
} from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import type { SavedConnection } from '@/api/connections'
import { getProtoSources, listSourceRevisions } from '@/api/protoSources'
import {
  useConnectionHealth,
  useConnections,
  useCreateConnection,
  useDeleteConnection,
  useDuplicateConnection,
  useTestConnection,
  useSettingsPaths,
} from '@/contexts/connection'
import { useMappingItems, useImportMappings } from '@/contexts/mappings'
import { useConnectionImportExport } from '@/components/connections/manager/useConnectionImportExport'
import { ConnectionCard } from '@/components/connections/manager/ConnectionCard'
import { CliContextImportDialog } from '@/components/connections/manager/CliContextImportDialog'
import type { ConnectionOutletContext } from '@/components/common/ConnectedLayout'
import { connectionPaths } from '@/utils/paths'
import { SettingsPage } from './SettingsPage'

const PING_CONCURRENCY = 5
const NO_CONNECTIONS: SavedConnection[] = []

export default function ConnectionsPage() {
  const navigate = useNavigate()
  const settingsPaths = useSettingsPaths()
  const ctx = useOutletContext<ConnectionOutletContext | undefined>()
  const activeConnectionId = ctx?.currentConnection?.id

  const { status: activeStatus } = useConnectionHealth(activeConnectionId ?? null)

  const { data: savedConnections, isLoading: connectionsLoading, error: connectionsError, refetch: refetchConnections } = useConnections()
  const connections = savedConnections ?? NO_CONNECTIONS
  const createConnectionMutation = useCreateConnection()
  const deleteConnectionMutation = useDeleteConnection()
  const duplicateConnectionMutation = useDuplicateConnection()
  const testConnectionMutation = useTestConnection({ silent: true })
  const { data: mappings = [] } = useMappingItems()
  const importMappingsMutation = useImportMappings()

  // pingingIds drives per-card spinners; progress is null when idle or
  // {done, total} during a sweep so the header can show "Pinging X / N".
  const [pingingIds, setPingingIds] = useState<Set<string>>(new Set())
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const pingingAll = progress !== null
  const [pendingDelete, setPendingDelete] = useState<SavedConnection | null>(null)
  const [cliImportOpen, setCliImportOpen] = useState(false)

  const { fileInputRef, triggerImport, handleExport, handleImport } = useConnectionImportExport({
    connections,
    mappings,
    createConnection: (conn) => createConnectionMutation.mutateAsync(conn),
    importMappings: (rows) => importMappingsMutation.mutateAsync(rows),
    loadSources: async () => (await getProtoSources()).items,
    loadFingerprints: async (sourceId) => (await listSourceRevisions(sourceId)).map((r) => r.fingerprint),
  })

  const handleDelete = (id: string) => {
    const target = connections.find((c) => c.id === id) ?? null
    setPendingDelete(target)
  }

  const confirmDelete = async () => {
    if (!pendingDelete) return
    try {
      await deleteConnectionMutation.mutateAsync({ id: pendingDelete.id })
    } catch { /* toasted by the global mutation handler */ } finally {
      setPendingDelete(null)
    }
  }

  const handleDuplicate = async (connection: SavedConnection) => {
    // Connection names are unique on the backend; probe "(copy)", "(copy 2)", …
    const taken = new Set(connections.map((c) => c.name))
    let name = `${connection.name} (copy)`
    for (let i = 2; taken.has(name); i++) {
      name = `${connection.name} (copy ${i})`
    }
    try {
      const created = await duplicateConnectionMutation.mutateAsync({ id: connection.id, name })
      toast.success(`Duplicated as "${created.name}"`)
    } catch { /* toasted by the global mutation handler */ }
  }

  const markPinging = (id: string, on: boolean) => {
    setPingingIds((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const handlePingOne = async (connection: SavedConnection) => {
    markPinging(connection.id, true)
    try {
      const result = await testConnectionMutation.mutateAsync({
        urls: connection.urls,
        connectionId: connection.id,
      })
      if (result.success) {
        toast.success(
          `${connection.name}: v${result.serverVersion} · ${result.rttMs}ms${result.jetstreamEnabled ? ' · JS' : ''}`,
        )
      } else {
        toast.error(`${connection.name}: ${result.error ? stripErrorCodePrefix(result.error) : 'failed'}`)
      }
    } catch (err) {
      const msg = getErrorMessage(err) || 'Test failed'
      toast.error(`${connection.name}: ${msg}`)
    } finally {
      markPinging(connection.id, false)
    }
  }

  const handlePingAll = async () => {
    if (connections.length === 0 || pingingAll) return
    setProgress({ done: 0, total: connections.length })
    let ok = 0
    let fail = 0
    let done = 0
    await mapWithLimit(connections, PING_CONCURRENCY, async (c) => {
      markPinging(c.id, true)
      try {
        const r = await testConnectionMutation.mutateAsync({ urls: c.urls, connectionId: c.id })
        if (r.success) ok++
        else fail++
      } catch {
        fail++
      } finally {
        markPinging(c.id, false)
        done++
        setProgress({ done, total: connections.length })
      }
    })
    setProgress(null)
    if (fail === 0) {
      toast.success(`All ${ok}/${connections.length} probes succeeded`)
    } else if (ok === 0) {
      toast.error(`All ${fail}/${connections.length} probes failed`)
    } else {
      toast.warning(`${ok}/${connections.length} ok, ${fail} failed`)
    }
  }

  return (
    <SettingsPage
      title="Connections"
      description="Manage saved NATS server connections"
      meta={savedConnections ? plural(connections.length, 'saved connection') : null}
      actions={
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            onChange={handleImport}
            className="hidden"
          />
          <Tooltip content="Test every saved connection in parallel and update their status">
            <Button
              variant="secondary"
              onClick={handlePingAll}
              disabled={pingingAll || connections.length === 0}
              icon={<RefreshIcon className={pingingAll ? 'animate-spin' : ''} />}
            >
              {pingingAll ? `Pinging ${progress?.done}/${progress?.total}…` : 'Ping all'}
            </Button>
          </Tooltip>
          <Tooltip content="Create connections from the contexts of the nats command-line tool">
            <Button variant="secondary" onClick={() => setCliImportOpen(true)} icon={<UploadIcon />}>
              From nats CLI
            </Button>
          </Tooltip>
          <Button variant="secondary" onClick={triggerImport} icon={<UploadIcon />}>
            Import
          </Button>
          <Button variant="secondary" onClick={() => void handleExport()} icon={<DownloadIcon />}>
            Export
          </Button>
          <Button onClick={() => navigate(settingsPaths.newConnection)} icon={<PlusIcon />}>
            New connection
          </Button>
        </>
      }
    >
      {connectionsLoading ? (
        <SkeletonRows className="p-4" />
      ) : !savedConnections ? (
        <QueryErrorState error={connectionsError} onRetry={() => void refetchConnections()} />
      ) : connections.length === 0 ? (
        <EmptyState
          icon={<BoltIcon className="w-full h-full" />}
          title="No saved connections yet"
          description="Add a NATS server connection to start browsing streams."
          action={
            <Button onClick={() => navigate(settingsPaths.newConnection)} icon={<PlusIcon />}>
              New connection
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {connections.map((conn) => (
            <ConnectionCard
              key={conn.id}
              connection={conn}
              status={conn.id === activeConnectionId ? activeStatus : undefined}
              isPinging={pingingIds.has(conn.id)}
              connectTo={connectionPaths(conn.id).streams}
              onPing={pingingAll ? undefined : () => handlePingOne(conn)}
              onDuplicate={pingingAll ? undefined : () => handleDuplicate(conn)}
              onEdit={pingingAll ? undefined : () => navigate(settingsPaths.connection(conn.id))}
              onDelete={pingingAll ? undefined : () => handleDelete(conn.id)}
            />
          ))}
        </div>
      )}
      <DestructiveConfirm
        isOpen={pendingDelete !== null}
        title="Delete connection"
        description={
          pendingDelete ? (
            <span>
              Permanently remove connection <strong className="break-all">{pendingDelete.name}</strong>?
              Saved credentials will be lost.
            </span>
          ) : null
        }
        confirmLabel="Delete"
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
      />
      {cliImportOpen && <CliContextImportDialog isOpen onClose={() => setCliImportOpen(false)} />}
    </SettingsPage>
  )
}
