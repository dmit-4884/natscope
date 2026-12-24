import { useState, type ReactNode } from 'react'
import type { MicroEndpoint, MicroInstance, MicroService } from '@/api/discovery'
import Tooltip from '@/components/common/Tooltip'
import { useConnectionPolicy } from '@/contexts/connection'
import { Badge, Button, CopyButton } from '@/components/ui'
import { formatCount, formatDateTime, formatNanoseconds, formatTimestamp } from '@/utils/formatters'
import { HealthBadge } from './HealthBadge'
import { InstanceJsonModal } from './InstanceJsonModal'
import { healthOf, sumWindows, type EndpointWindow, type WindowTotal } from './serviceRates'
import {
  formatErrorShare,
  formatRequestRate,
  formatWindowAverage,
  hasWildcard,
  serviceTotals,
  shortInstanceId,
} from './servicesUtils'

interface Props {
  service: MicroService
  statsShown: boolean
  windows: EndpointWindow[] | null
  onCall: (endpoint: MicroEndpoint) => void
}

const MEASURING = 'Measuring: rates appear after the next refresh'
const DEFAULT_QUEUE_GROUP = 'q'

function MetadataChips({ metadata }: { metadata: Record<string, string> }) {
  // The server sends them in any order.
  const entries = Object.entries(metadata).sort(([a], [b]) => a.localeCompare(b))
  if (entries.length === 0) return null
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {entries.map(([k, v]) => (
        <span key={k} className="max-w-full break-all rounded bg-surface-tertiary px-1.5 py-0.5 text-2xs font-mono text-content-secondary">
          {k}={v}
        </span>
      ))}
    </div>
  )
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-2xs font-semibold uppercase tracking-wide text-content-tertiary">{label}</dt>
      <dd className="mt-0.5 text-base font-semibold text-content-primary tabular-nums">{value}</dd>
      {note && <dd className="text-xs text-content-tertiary tabular-nums">{note}</dd>}
    </div>
  )
}

function Metrics({ window }: { window: WindowTotal | undefined }) {
  if (!window) {
    return (
      <Tooltip content={MEASURING}>
        <span className="block text-xs text-content-muted">Measuring…</span>
      </Tooltip>
    )
  }
  if (window.requests === 0) return <p className="text-xs text-content-tertiary">No requests right now</p>
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs tabular-nums text-content-secondary">
      <div className="flex gap-1">
        <dt className="sr-only">Rate</dt>
        <dd className="text-content-primary">{formatRequestRate(window)}</dd>
      </div>
      <div className="flex gap-1">
        <dt className="order-last">errors</dt>
        <dd className={window.errors > 0 ? 'font-medium text-status-error-text' : 'text-content-primary'}>{formatErrorShare(window)}</dd>
      </div>
      <div className="flex gap-1">
        <dt className="order-last">avg</dt>
        <dd className="text-content-primary">{formatWindowAverage(window)}</dd>
      </div>
    </dl>
  )
}

function Row({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">{children}</div>
      {action && <div className="shrink-0">{action}</div>}
    </li>
  )
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-content-tertiary">{children}</h4>
}

function EndpointRow({ endpoint, window, statsShown, onCall }: {
  endpoint: MicroEndpoint
  window: WindowTotal | undefined
  statsShown: boolean
  onCall?: (endpoint: MicroEndpoint) => void
}) {
  const method = endpoint.proto_method
  return (
    <Row
      action={
        onCall && (
          <Tooltip
            content={
              hasWildcard(endpoint.subject)
                ? 'Opens Request / Reply; fill in the wildcard tokens there'
                : 'Send a request to this endpoint in Request / Reply'
            }
          >
            <Button size="sm" variant="secondary" onClick={() => onCall(endpoint)} aria-label={`Call ${endpoint.name}`}>
              Call
            </Button>
          </Tooltip>
        )
      }
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="break-all text-sm font-medium text-content-primary">{endpoint.name}</span>
        {method && (
          <Tooltip content={`${method.input_type} → ${method.output_type}`}>
            <span className="inline-flex">
              <Badge variant="primary" size="sm">
                {method.service.split('.').pop()}.{method.method}
              </Badge>
            </span>
          </Tooltip>
        )}
        {!endpoint.queue_group && (
          <Tooltip content="No queue group: every instance answers each request, and the fastest reply wins">
            <span className="inline-flex">
              <Badge size="sm">all instances answer</Badge>
            </span>
          </Tooltip>
        )}
        {endpoint.queue_group && endpoint.queue_group !== DEFAULT_QUEUE_GROUP && (
          <Tooltip content="Queue group: one of its members answers each request">
            <span className="inline-flex">
              <Badge size="sm">queue {endpoint.queue_group}</Badge>
            </span>
          </Tooltip>
        )}
      </div>
      <div className="mt-0.5 flex min-w-0 items-center gap-1">
        <code className="break-all text-xs text-content-secondary">{endpoint.subject}</code>
        <CopyButton value={endpoint.subject} label={`Copy ${endpoint.subject}`} size="sm" />
      </div>
      {statsShown && (
        <div className="mt-1">
          <Metrics window={window} />
        </div>
      )}
      <MetadataChips metadata={endpoint.metadata} />
    </Row>
  )
}

function InstanceRow({ instance, window, statsShown, onInspect }: {
  instance: MicroInstance
  window: WindowTotal | undefined
  statsShown: boolean
  onInspect: (instance: MicroInstance) => void
}) {
  return (
    <Row
      action={
        <Button size="sm" variant="ghost" onClick={() => onInspect(instance)} aria-label={`Show the raw replies of ${instance.id}`}>
          Raw JSON
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="inline-flex items-center gap-1">
          <code className="text-sm text-content-primary" title={instance.id}>
            {shortInstanceId(instance.id)}
          </code>
          <CopyButton value={instance.id} label={`Copy instance ID ${instance.id}`} size="sm" />
        </span>
        {instance.version && <Badge size="sm">v{instance.version}</Badge>}
      </div>
      <div className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-content-tertiary">
        {!!instance.started && (
          <span title={formatDateTime(instance.started)}>started {formatTimestamp(instance.started, 'relative')}</span>
        )}
        {instance.rtt_ns !== undefined && (
          <Tooltip content="How long the instance took to answer the last discovery request">
            <span className="tabular-nums">answers in {formatNanoseconds(instance.rtt_ns)}</span>
          </Tooltip>
        )}
      </div>
      {statsShown && (
        <div className="mt-1">
          <Metrics window={window} />
        </div>
      )}
      <MetadataChips metadata={instance.metadata} />
    </Row>
  )
}

export function ServiceDetail({ service, statsShown, windows, onCall }: Props) {
  const { readOnly } = useConnectionPolicy()
  const [inspected, setInspected] = useState<MicroInstance | null>(null)
  const of = (match: (w: EndpointWindow) => boolean) =>
    windows ? sumWindows(windows, (w) => w.service === service.name && match(w)) : undefined
  const serviceWindow = of(() => true)
  const totals = serviceTotals(service)

  const lastErrors = service.instances.flatMap((instance) =>
    instance.endpoints
      .filter((e) => e.stats?.last_error)
      .map((e) => ({ instance, endpoint: e, error: e.stats?.last_error ?? '' })),
  )

  return (
    <section aria-label={`Service ${service.name}`} className="px-4 py-4 space-y-6 sm:px-6 sm:py-5" data-testid="service-detail">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="min-w-0 break-words text-base font-semibold text-content-primary">{service.name}</h3>
          {service.versions.map((v) => (
            <Badge key={v} size="sm">
              v{v}
            </Badge>
          ))}
          {statsShown && <HealthBadge health={healthOf(serviceWindow)} />}
        </div>
        {service.description && <p className="mt-1 text-sm text-content-secondary">{service.description}</p>}
        {statsShown && (
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:flex sm:flex-wrap sm:gap-x-10" data-testid="service-stats">
            <Stat
              label="Requests"
              value={serviceWindow ? formatRequestRate(serviceWindow) : '…'}
              note={totals ? `${formatCount(totals.requests)} since start` : undefined}
            />
            <Stat
              label="Errors"
              value={serviceWindow ? formatErrorShare(serviceWindow) : '…'}
              note={totals ? `${formatCount(totals.errors)} since start` : undefined}
            />
            <Stat
              label="Avg time"
              value={serviceWindow ? formatWindowAverage(serviceWindow) : '…'}
              note={totals && totals.requests > 0 ? `${formatNanoseconds(totals.averageNs)} since start` : undefined}
            />
            <Stat label="Instances" value={String(service.instances.length)} />
          </dl>
        )}
      </div>

      <div>
        <SectionTitle>Endpoints · {service.endpoints.length}</SectionTitle>
        {service.endpoints.length > 0 ? (
          <ul aria-label="Endpoints" className="divide-y divide-gray-100 rounded-md border border-border">
            {service.endpoints.map((e) => (
              <EndpointRow
                key={`${e.name} ${e.subject}`}
                endpoint={e}
                window={of((w) => w.endpoint === e.name && w.subject === e.subject)}
                statsShown={statsShown}
                onCall={readOnly ? undefined : onCall}
              />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-content-tertiary">This service has no endpoints.</p>
        )}
        {lastErrors.length > 0 && (
          <div className="mt-3">
            <h5 className="mb-1 text-2xs font-semibold uppercase tracking-wide text-content-tertiary">Last errors</h5>
            <ul className="space-y-1" aria-label="Last errors">
              {lastErrors.map(({ instance, endpoint, error }) => (
                <li key={`${instance.id} ${endpoint.name} ${endpoint.subject}`} className="break-words text-xs text-content-secondary">
                  <span className="font-medium text-content-primary">{endpoint.name}</span>
                  <span className="text-content-tertiary">
                    {' '}
                    on {shortInstanceId(instance.id)}
                    {instance.version && ` (v${instance.version})`}:{' '}
                  </span>
                  <span className="font-mono text-status-error-text">{error}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div>
        <SectionTitle>Instances · {service.instances.length}</SectionTitle>
        <ul aria-label="Instances" className="divide-y divide-gray-100 rounded-md border border-border">
          {service.instances.map((i) => (
            <InstanceRow
              key={i.id}
              instance={i}
              window={of((w) => w.instance === i.id)}
              statsShown={statsShown}
              onInspect={setInspected}
            />
          ))}
        </ul>
      </div>

      {inspected && <InstanceJsonModal serviceName={service.name} instance={inspected} onClose={() => setInspected(null)} />}
    </section>
  )
}
