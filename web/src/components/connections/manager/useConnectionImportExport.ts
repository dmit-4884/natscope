import { useRef } from 'react'
import { downloadBlob } from '@/utils/download'
import { toast } from '@/utils/toast'
import type { ConnectionLabel, CreateConnectionRequest, LabelColor, SavedConnection } from '@/api/connections'
import { getErrorMessage } from '@/api/errors'
import type { MappingImportRow, MappingItem } from '@/api/mappings'
import { plural } from '@/utils/plural'
import {
  AuthConfig,
  inboxPrefixError,
  jetStreamTargetErrors,
  toApiAuthConfig,
  toApiConnectionConfig,
  toApiTlsConfig,
} from '@/contexts/connection'
import { LABEL_COLORS } from '../labelStyles'
import { exportMappings, readMappings } from './mappingRows'

interface Options {
  connections: SavedConnection[]
  mappings: MappingItem[]
  createConnection: (req: CreateConnectionRequest) => Promise<unknown>
  importMappings: (rows: MappingImportRow[]) => Promise<{ created: number; updated: number }>
  /** The proto sources that are here now. */
  loadSources: () => Promise<{ id: string; name: string }[]>
  /** The schema versions a mapping to the source can be pinned to. */
  loadFingerprints: (sourceId: string) => Promise<string[]>
}

/** Names some entries of a list and counts the rest. */
function some(names: string[]): string {
  const shown = names.slice(0, 5).join(', ')
  return names.length > 5 ? `${shown} and ${names.length - 5} more` : shown
}

function importedLabel(label: unknown): ConnectionLabel | undefined {
  if (!label || typeof label !== 'object') return undefined
  const { text, color } = label as Partial<ConnectionLabel>
  if (typeof text !== 'string' || !text.trim()) return undefined
  return { text: text.trim(), color: LABEL_COLORS.includes(color as LabelColor) ? (color as LabelColor) : 'gray' }
}

function importedConnectionConfig(raw: unknown): ReturnType<typeof toApiConnectionConfig> | null {
  if (!raw || typeof raw !== 'object') return undefined
  const c = raw as Record<string, unknown>
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  const flag = (v: unknown) => v === true
  const edits = { inboxPrefix: text(c.inboxPrefix), jetstreamDomain: text(c.jetstreamDomain), jetstreamApiPrefix: text(c.jetstreamApiPrefix) }
  const target = jetStreamTargetErrors(edits.jetstreamDomain, edits.jetstreamApiPrefix)
  if (target.domain || target.prefix || inboxPrefixError(edits.inboxPrefix)) return null
  return toApiConnectionConfig(
    {
      connectTimeout: typeof c.connectTimeout === 'number' && c.connectTimeout > 0 ? c.connectTimeout : undefined,
      connectionName: text(c.connectionName) || undefined,
      noEcho: flag(c.noEcho),
      noRandomize: flag(c.noRandomize),
      ignoreDiscoveredServers: flag(c.ignoreDiscoveredServers),
    },
    edits,
  )
}

/** The TLS settings an export holds. A client certificate and its key are never in it, so the import does not look for them. */
function importedTls(raw: unknown): ReturnType<typeof toApiTlsConfig> {
  if (!raw || typeof raw !== 'object') return undefined
  const { caCert, skipVerify, tlsFirst } = raw as Record<string, unknown>
  return toApiTlsConfig(
    {
      caCert: typeof caCert === 'string' ? caCert : '',
      clientCert: '',
      clientKey: '',
      skipVerify: skipVerify === true,
      tlsFirst: tlsFirst === true,
    },
    { explicit: false },
  )
}

/** The connections as a file, with the mappings and without credentials. */
export function useConnectionImportExport({
  connections,
  mappings,
  createConnection,
  importMappings,
  loadSources,
  loadFingerprints,
}: Options) {
  const fileInputRef = useRef<HTMLInputElement>(null)

  const triggerImport = () => fileInputRef.current?.click()

  const handleExport = async () => {
    let sources: { id: string; name: string }[]
    try {
      sources = mappings.length > 0 ? await loadSources() : []
    } catch (e) {
      toast.error(`Export failed: ${getErrorMessage(e)}`)
      return
    }
    // SECURITY: never write credentials to a shareable file — strip auth
    // secrets and TLS private material; keep only method, username, CA cert.
    const redactedConnections = connections.map((c) => ({
      ...c,
      auth: c.auth ? { method: c.auth.method, username: c.auth.username } : undefined,
      tls: c.tls
        ? { caCert: c.tls.caCert, skipVerify: c.tls.skipVerify, tlsFirst: c.tls.tlsFirst }
        : undefined,
    }))
    const config = {
      version: 2,
      connections: redactedConnections,
      mappings: exportMappings(mappings, sources),
      exported_at: new Date().toISOString(),
    }
    downloadBlob(JSON.stringify(config, null, 2), `natscope-config-${new Date().toISOString().split('T')[0]}.json`)
    toast.warning(
      'Credentials excluded from export. Passwords, tokens, NKeys, and TLS private keys are never written to the export file — re-enter them after importing.',
    )
  }

  /** Imports the mappings of a file and returns what came of them for the summary. */
  const bringMappings = async (raw: unknown): Promise<{ summary: string[]; imported: number; failed: boolean }> => {
    if (!Array.isArray(raw) || raw.length === 0) return { summary: [], imported: 0, failed: false }
    try {
      const { rows, withoutSource, malformed } = readMappings(raw, await loadSources())
      if (withoutSource.length > 0) {
        toast.warning(
          `${plural(withoutSource.length, 'mapping')} left out, because the proto source is not here: ${some(withoutSource)}. ` +
            'Add the source and map the pattern in Mappings, or move everything with Settings, Workspace.',
        )
      }
      const { created, updated } = rows.length > 0 ? await importMappings(rows) : { created: 0, updated: 0 }
      await warnOfLostPins(rows)
      return {
        summary: [
          created > 0 ? `${plural(created, 'mapping')} added` : '',
          updated > 0 ? `${plural(updated, 'mapping')} updated` : '',
          withoutSource.length > 0 ? `${plural(withoutSource.length, 'mapping')} left out` : '',
          malformed > 0 ? `${plural(malformed, 'malformed mapping')} left out` : '',
        ].filter(Boolean),
        imported: created + updated,
        failed: malformed > 0,
      }
    } catch (e) {
      toast.error(`The mappings were not imported: ${getErrorMessage(e)}`)
      return { summary: ['no mappings'], imported: 0, failed: true }
    }
  }

  const warnOfLostPins = async (rows: MappingImportRow[]) => {
    const lost: string[] = []
    for (const { pattern, sourceId, pinnedFingerprint } of rows) {
      if (!pinnedFingerprint) continue
      const here = await loadFingerprints(sourceId).catch(() => [pinnedFingerprint])
      if (!here.includes(pinnedFingerprint)) lost.push(pattern)
    }
    if (lost.length === 0) return
    toast.warning(
      `Pinned to a schema version that is not here: ${some(lost)}. Their messages stay undecoded until you choose another version in Mappings. ` +
        'A workspace export takes the pinned versions along.',
    )
  }

  const handleImport = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = async (e) => {
      try {
        const content = e.target?.result as string
        const config = JSON.parse(content)

        if (!config.connections || !Array.isArray(config.connections)) {
          toast.error('Invalid config file format')
          return
        }

        const existingNames = new Set(connections.map((c) => c.name))
        let imported = 0
        let skipped = 0
        let failed = 0
        for (const conn of config.connections as Partial<SavedConnection>[]) {
          if (!conn || typeof conn.name !== 'string' || !conn.name.trim() ||
              !Array.isArray(conn.urls) || conn.urls.length === 0 ||
              conn.urls.some((u) => typeof u !== 'string' || !u.trim())) {
            failed++
            toast.error(`Skipped malformed connection entry${conn?.name ? `: ${conn.name}` : ''}`)
            continue
          }
          if (existingNames.has(conn.name)) {
            skipped++
            continue
          }
          const connectionConfig = importedConnectionConfig(conn.connection)
          if (connectionConfig === null) {
            failed++
            toast.error(`Skipped ${conn.name}: its JetStream domain, API prefix or inbox prefix is malformed`)
            continue
          }
          try {
            const authProto = conn.auth
              ? toApiAuthConfig(AuthConfig.fromTrusted(conn.auth))
              : undefined
            await createConnection({
              name: conn.name,
              description: conn.description,
              urls: conn.urls,
              auth: authProto,
              tls: importedTls(conn.tls),
              connection: connectionConfig,
              readOnly: conn.readOnly === true,
              label: importedLabel(conn.label),
            })
            imported++
          } catch {
            failed++
            toast.error(`Failed to import connection: ${conn.name}`)
          }
        }

        const mappingsResult = await bringMappings(config.mappings)

        const summary = [
          `${plural(imported, 'connection')} imported`,
          skipped > 0 ? `${skipped} already present` : null,
          failed > 0 ? `${failed} failed` : null,
          ...mappingsResult.summary,
        ].filter(Boolean).join(', ')
        if ((failed > 0 || mappingsResult.failed) && imported + mappingsResult.imported === 0) {
          toast.error(`Import finished: ${summary}`)
        } else {
          toast.success(`Import finished: ${summary}`)
        }
        if (imported > 0) {
          toast.warning(
            'Imported connections have no credentials — passwords, tokens, NKeys, and TLS keys were stripped during export. Open each connection and re-enter its credentials before connecting.',
          )
        }
      } catch {
        toast.error('Failed to import configuration. Please check the file format.')
      }
    }
    reader.readAsText(file)

    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  return { fileInputRef, triggerImport, handleExport, handleImport }
}
