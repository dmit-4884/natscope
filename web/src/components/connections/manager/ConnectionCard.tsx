import { Link } from 'react-router-dom'
import type { SavedConnection } from '@/api/connections'
import { stripErrorCodePrefix } from '@/api/errors'
import { Badge, LockClosedIcon, RowActionButton } from '@/components/ui'
import { formatDate } from '@/utils/formatters'
import type { ConnectionStatus } from '@/contexts/connection'
import { ConnectionBadges } from '../ConnectionBadges'
import { STATUS_VIEW } from '../statusView'
import { AUTH_LABELS, lacksCredentials } from './connectionFormData'

interface Props {
  connection: SavedConnection
  /** The state of the connection this tab works with; undefined for the others. */
  status?: ConnectionStatus
  isPinging?: boolean
  /** The page the Connect button opens. */
  connectTo: string
  onPing?: () => void
  onDuplicate?: () => void
  onEdit?: () => void
  onDelete?: () => void
}

/** Render an absolute timestamp as "X seconds/minutes/hours/days ago". */
function relativeTime(ms: number): string {
  if (!ms) return ''
  const diff = Date.now() - ms
  if (diff < 0) return 'just now'
  const sec = Math.round(diff / 1000)
  if (sec < 60) return 'just now'
  const min = Math.round(sec / 60)
  if (min < 60) return `${min} min ago`
  const hour = Math.round(min / 60)
  if (hour < 24) return `${hour}h ago`
  const day = Math.round(hour / 24)
  if (day < 7) return `${day}d ago`
  return formatDate(ms)
}

export function ConnectionCard({
  connection,
  status,
  isPinging = false,
  connectTo,
  onPing,
  onDuplicate,
  onEdit,
  onDelete,
}: Props) {
  const authLabel =
    connection.auth && connection.auth.method !== 'none'
      ? connection.auth.username || AUTH_LABELS[connection.auth.method]
      : null

  const meta = connection.meta
  const hasMtls = !!connection.tls?.clientCert && connection.tls.hasClientKey
  const hasTls =
    !!connection.tls &&
    (!!connection.tls.caCert || hasMtls || connection.tls.skipVerify || connection.tls.tlsFirst)
  const skipVerify = !!connection.tls?.skipVerify

  const isActive = status !== undefined
  const failed = meta && !meta.lastSuccess
  // The live state of the tab's own connection says more than the last test of it.
  const dot = isActive
    ? { className: STATUS_VIEW[status].dot, label: STATUS_VIEW[status].label }
    : failed
      ? { className: 'bg-red-400', label: 'The last test failed' }
      : { className: 'bg-gray-300', label: 'Not opened here' }

  return (
    <div
      className={`group relative rounded-lg border transition-all ${
        status === 'connected'
          ? 'border-green-200 bg-status-success-bg/50 shadow-sm'
          : failed
            ? 'border-red-200 bg-status-error-bg/30 hover:shadow-sm'
            : 'border-border bg-surface-primary hover:border-border-strong hover:shadow-sm'
      }`}
    >
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <div role="img" aria-label={dot.label} className={`w-2.5 h-2.5 rounded-full shrink-0 ${dot.className}`} />

        {/* min-w keeps the name readable; when space runs out the action
            cluster wraps onto its own row instead of crushing the text. */}
        <div className="flex-1 min-w-[200px]">
          <div className="flex items-center gap-2">
            <span className="font-medium text-sm text-content-primary truncate" title={connection.name}>{connection.name}</span>
            <ConnectionBadges policy={{ readOnly: connection.readOnly, label: connection.label ?? null }} />
            {isActive && (
              <Badge variant={STATUS_VIEW[status].tone} size="sm">
                {STATUS_VIEW[status].label}
              </Badge>
            )}
          </div>
          {connection.description && (
            <p
              className="text-xs text-content-tertiary truncate mt-0.5"
              title={connection.description}
            >
              {connection.description}
            </p>
          )}
          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
            <span className="text-xs text-content-muted font-mono truncate" title={connection.urls.join(', ')}>
              {connection.urls.join(', ')}
            </span>
            {authLabel && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-2xs bg-surface-tertiary text-content-tertiary rounded-full shrink-0">
                <LockClosedIcon className="w-2.5 h-2.5" />
                {authLabel}
              </span>
            )}
            {hasTls && (
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-2xs rounded-full shrink-0 ${
                  skipVerify
                    ? 'bg-status-warning-light text-amber-700'
                    : 'bg-status-success-light text-emerald-700'
                }`}
                title={
                  skipVerify
                    ? 'TLS enabled — certificate verification disabled'
                    : hasMtls
                      ? 'mTLS — client certificate authentication'
                      : 'TLS enabled'
                }
              >
                {hasMtls ? 'mTLS' : skipVerify ? 'TLS skip-verify' : 'TLS'}
              </span>
            )}
            {connection.urls.length > 1 && (
              <span className="inline-flex items-center px-1.5 py-0.5 text-2xs bg-accent-light text-accent rounded-full shrink-0">
                {connection.urls.length} nodes
              </span>
            )}
            {meta?.serverVersion && (
              <span className="text-2xs text-content-muted">v{meta.serverVersion}</span>
            )}
            {meta?.lastSuccess && meta.lastRttMs !== undefined && (
              <span className="text-2xs text-content-muted">{meta.lastRttMs}ms</span>
            )}
            {meta && meta.lastTestedAt > 0 && (
              <span className="text-2xs text-content-muted">
                {meta.lastSuccess ? '' : 'fail · '}
                {relativeTime(meta.lastTestedAt)}
              </span>
            )}
          </div>
          {connection.secretsMissing && (
            <p className="text-2xs text-status-error-text mt-1">
              The credentials of this connection are lost. Edit it to enter them again.
            </p>
          )}
          {lacksCredentials(connection) && (
            <p className="text-2xs text-status-warning-text mt-1">
              No {connection.auth?.method === 'userpass' ? 'password' : 'credentials'} saved, as after an import. Edit it to enter them.
            </p>
          )}
          {failed && meta.lastError && (
            <p
              className="text-2xs text-status-error-text mt-1 truncate"
              title={meta.lastError}
            >
              {stripErrorCodePrefix(meta.lastError)}
            </p>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0 ml-auto">
          {!isActive && (
            <Link
              to={connectTo}
              className="px-3 py-1.5 text-xs font-medium bg-accent text-content-inverse rounded-md hover:bg-accent-hover transition-colors shadow-sm"
            >
              Connect
            </Link>
          )}
          {onPing && (
            <RowActionButton
              kind="ping"
              onClick={onPing}
              disabled={isPinging}
              spinning={isPinging}
              label={`Ping ${connection.name}`}
              title="Test this connection"
            />
          )}
          {onDuplicate && (
            <RowActionButton
              kind="duplicate"
              onClick={onDuplicate}
              label={`Duplicate ${connection.name}`}
              title="Duplicate connection"
            />
          )}
          {onEdit && (
            <RowActionButton
              kind="edit"
              onClick={onEdit}
              label={`Edit ${connection.name}`}
              title="Edit connection"
            />
          )}
          {onDelete && (
            <RowActionButton
              kind="delete"
              onClick={onDelete}
              label={`Delete ${connection.name}`}
              title="Delete connection"
            />
          )}
        </div>
      </div>
    </div>
  )
}
