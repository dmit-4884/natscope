import { useRef } from 'react'
import { downloadBlob } from '@/utils/download'
import { toast } from '@/utils/toast'
import type { ConnectionLabel, CreateConnectionRequest, LabelColor, SavedConnection } from '@/api/connections'
import type { Framing } from '@/api/framing'
import {
  AuthConfig,
  inboxPrefixError,
  jetStreamTargetErrors,
  toApiAuthConfig,
  toApiConnectionConfig,
  toApiTlsConfig,
} from '@/contexts/connection'
import type { MappingItem } from '@/contexts/mappings'
import { exportFraming, importFraming } from '@/components/mappings/framingExport'
import { LABEL_COLORS } from '../labelStyles'

interface MappingRow {
  pattern: string
  messageType: string
  sourceId: string
  framing?: Framing
}

interface Options {
  connections: SavedConnection[]
  mappings: MappingItem[]
  createConnection: (req: CreateConnectionRequest) => Promise<unknown>
  importMappings: (rows: MappingRow[]) => Promise<unknown>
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

/** v2 export format; import drops mappings without a `sourceId` or with malformed framing. */
export function useConnectionImportExport({
  connections,
  mappings,
  createConnection,
  importMappings,
}: Options) {
  const fileInputRef = useRef<HTMLInputElement>(null)

  const triggerImport = () => fileInputRef.current?.click()

  const handleExport = () => {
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
      mappings: mappings.map((m) => ({
        pattern: m.pattern,
        messageType: m.messageType,
        sourceId: m.sourceId,
        framing: exportFraming(m.framing),
      })),
      exported_at: new Date().toISOString(),
    }
    downloadBlob(JSON.stringify(config, null, 2), `natscope-config-${new Date().toISOString().split('T')[0]}.json`)
    toast.warning(
      'Credentials excluded from export. Passwords, tokens, NKeys, and TLS private keys are never written to the export file — re-enter them after importing.',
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

        if (Array.isArray(config.mappings)) {
          const incoming = config.mappings as Array<{
            pattern?: string
            messageType?: string
            sourceId?: string
            framing?: unknown
          }>
          const valid: MappingRow[] = []
          for (const m of incoming) {
            const framing = importFraming(m.framing)
            if (!m.pattern || !m.messageType || !m.sourceId || framing === null) continue
            valid.push({ pattern: m.pattern, messageType: m.messageType, sourceId: m.sourceId, framing })
          }
          if (valid.length > 0) {
            await importMappings(valid)
          }
        }

        const summary = [
          `${imported} imported`,
          skipped > 0 ? `${skipped} already present` : null,
          failed > 0 ? `${failed} failed` : null,
        ].filter(Boolean).join(', ')
        if (failed > 0 && imported === 0) {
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
