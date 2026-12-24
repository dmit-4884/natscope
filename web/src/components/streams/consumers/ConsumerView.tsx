import type { ReactNode } from 'react'
import { READ_ONLY_HINT } from '@/components/connections/readOnly'
import { Alert, Badge, Button, CopyButton, PencilIcon, RefreshIcon, InfoIcon } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import JsonViewer from '@/components/common/JsonViewer'
import { stringifyJson } from '@/utils/json'
import type { ConsumerInfo } from '@/types/nats'
import { formatCount, formatDateTime, formatNsDuration } from '@/utils/formatters'
import { consumerConfigToNatsCli } from '../natsCli'
import { StatCard, ConfigRow } from './consumerHelpers'
import { getFilterSubjectsArray } from './consumerUtils'
import { ConsumerPriority } from './ConsumerPriority'
import { consumerKind, type ConsumerIssue } from './consumerHealth'

interface Props {
  consumer: ConsumerInfo
  streamName: string
  isFetching: boolean
  onRefetch: () => void
  onEdit: () => void
  onPause: () => void
  onResume: () => void
  onReset: () => void
  onUnpin: (group: string) => void
  onDelete: () => void
  readOnly?: boolean
  isResuming: boolean
  isPausing: boolean
  isResetting: boolean
  isUnpinning: boolean
  /** When set, the server doesn't support pause/resume — buttons are disabled with this tooltip. */
  pauseUnsupportedReason?: string
  /** When set, the server doesn't support consumer reset — the button is disabled with this tooltip. */
  resetUnsupportedReason?: string
  /** When set, the server doesn't support priority groups — unpin is disabled with this tooltip. */
  unpinUnsupportedReason?: string
  issues?: ConsumerIssue[]
  position?: ReactNode
}

function formatPauseUntil(pauseUntil: string | undefined): string | null {
  if (!pauseUntil) return null
  const parsed = new Date(pauseUntil)
  return Number.isNaN(parsed.getTime()) ? pauseUntil : formatDateTime(parsed)
}

export function ConsumerView({
  consumer,
  streamName,
  isFetching,
  onRefetch,
  onEdit,
  onPause,
  onResume,
  onReset,
  onUnpin,
  onDelete,
  readOnly = false,
  isResuming,
  isPausing,
  isResetting,
  isUnpinning,
  pauseUnsupportedReason,
  resetUnsupportedReason,
  unpinUnsupportedReason,
  issues = [],
  position,
}: Props) {
  const isPaused = consumer.paused === true
  const pauseUntilLabel = formatPauseUntil(consumer.pause_until)
  const filterSubjects = getFilterSubjectsArray(consumer)
  const maxAckPending = consumer.config?.max_ack_pending

  return (
    <>
      <div className="flex items-center px-4 py-3 border-b bg-surface-secondary shrink-0 min-w-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="font-semibold text-content-primary truncate" title={consumer.name}>{consumer.name}</h3>
            {consumerKind(consumer) === 'push' && (
              <Badge variant="primary" size="sm">
                Push
              </Badge>
            )}
            {!consumer.config?.durable_name && (
              <Tooltip content="No durable name — the server removes this consumer after the inactivity threshold">
                <Badge variant="default" size="sm">
                  Ephemeral
                </Badge>
              </Tooltip>
            )}
            {isPaused && (
              <Badge variant="warning" size="sm">
                Paused
              </Badge>
            )}
          </div>
          {consumer.config?.description && (
            <p className="text-sm text-content-tertiary mt-0.5">{consumer.config.description}</p>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,600px),1fr))] gap-4 items-start">
          <div className="flex flex-col gap-4">
            {issues.length > 0 && (
              <Alert
                variant={issues.some((i) => i.severity === 'error') ? 'error' : 'warning'}
                title="What holds it back"
                data-testid="consumer-problems"
              >
                <ul className="space-y-1.5">
                  {issues.map((issue) => (
                    <li key={issue.kind}>
                      <span className="font-medium">{issue.label}.</span> {issue.detail}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}

            {/* Stats */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <StatCard
                label="Pending"
                value={consumer.num_pending ?? 0}
                highlight={consumer.num_pending > 0 ? 'warning' : undefined}
                hint="Messages waiting to be delivered to this consumer"
              />
              <StatCard
                label="Ack Pending"
                value={consumer.num_ack_pending ?? 0}
                highlight={consumer.num_ack_pending > 0 ? 'warning' : undefined}
                hint="Messages delivered but not yet acknowledged"
              />
              <StatCard
                label="Delivered"
                value={consumer.delivered?.consumer_seq ?? 0}
                hint="Total messages delivered to this consumer"
              />
              <StatCard
                label="Redelivered"
                value={consumer.num_redelivered ?? 0}
                hint="Messages that were redelivered due to timeout or negative ack"
              />
            </div>

            {position}

            {/* Configuration */}
            <div className="bg-surface-primary rounded-lg border">
              <div className="px-4 py-3 border-b bg-surface-secondary flex items-center justify-between gap-3">
                <h3 className="font-medium text-content-primary">Configuration</h3>
                <div className="flex items-center gap-1">
                  <Tooltip content="Refresh">
                    <Button variant="ghost" size="sm" onClick={onRefetch} disabled={isFetching} aria-label="Refresh">
                      <RefreshIcon className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} />
                    </Button>
                  </Tooltip>
                  {!readOnly && (
                    <Button variant="secondary" size="sm" onClick={onEdit}>
                      <PencilIcon className="w-4 h-4 mr-1.5" />
                      Edit
                    </Button>
                  )}
                </div>
              </div>
              <div className="p-4">
                <div className="mb-4 pb-4 border-b">
                  <div className="flex items-center gap-1.5 text-sm text-content-tertiary mb-2">
                    Filter Subject
                    <Tooltip content="Subject pattern to filter messages. Supports wildcards (* and >)" position="bottom">
                      <InfoIcon className="w-3.5 h-3.5 text-content-muted hover:text-content-tertiary" />
                    </Tooltip>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {filterSubjects.length === 0 ? (
                      <span className="text-xs text-content-tertiary">— all subjects</span>
                    ) : (
                      filterSubjects.map((subject, idx) => (
                        <span key={idx} className="px-2 py-1 bg-accent-light text-accent-text text-xs font-mono rounded">
                          {subject}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,340px),1fr))] gap-x-6 gap-y-1">
                  <ConfigRow
                    label="Deliver Policy"
                    value={consumer.config?.deliver_policy || '-'}
                    hint="Where to start delivering messages: all (from beginning), last (last message), new (only new), by_start_sequence, by_start_time"
                  />
                  <ConfigRow
                    label="Ack Policy"
                    value={consumer.config?.ack_policy || '-'}
                    hint="How messages are acknowledged: explicit (each message), all (cumulative), none (no ack required)"
                  />
                  <ConfigRow
                    label="Ack Wait"
                    value={consumer.config?.ack_wait ? formatNsDuration(consumer.config.ack_wait) : '-'}
                    hint="Time the server waits for an acknowledgment before redelivering the message"
                  />
                  <ConfigRow
                    label="Max Deliver"
                    value={
                      consumer.config?.max_deliver === -1
                        ? 'Unlimited'
                        : String(consumer.config?.max_deliver ?? '-')
                    }
                    hint="Maximum number of delivery attempts for a message before it's considered undeliverable"
                  />
                  <ConfigRow
                    label="Max Ack Pending"
                    value={maxAckPending == null ? '-' : maxAckPending < 0 ? 'Unlimited' : formatCount(maxAckPending)}
                    hint="Maximum number of outstanding unacknowledged messages allowed"
                  />
                  {consumer.config?.deliver_subject ? (
                    <>
                      <ConfigRow label="Deliver Subject" value={consumer.config.deliver_subject} mono hint="Where this push consumer sends its messages" />
                      {consumer.config.deliver_group && (
                        <ConfigRow label="Deliver Group" value={consumer.config.deliver_group} mono hint="The queue group whose members share the messages" />
                      )}
                      <ConfigRow label="Flow Control" value={consumer.config.flow_control ? 'On' : 'Off'} hint="The server slows down for a subscriber that does not keep up" />
                      {!!consumer.config.idle_heartbeat && (
                        <ConfigRow label="Idle Heartbeat" value={formatNsDuration(consumer.config.idle_heartbeat)} hint="How often the server says that it is there when it has nothing to deliver" />
                      )}
                    </>
                  ) : (
                    <ConfigRow
                      label="Max Waiting"
                      value={consumer.config?.max_waiting ? formatCount(consumer.config.max_waiting) : '-'}
                      hint="Maximum number of waiting pull requests"
                    />
                  )}
                  {consumer.config?.inactive_threshold && (
                    <ConfigRow
                      label="Inactive Threshold"
                      value={formatNsDuration(consumer.config.inactive_threshold)}
                      hint="Time after which an ephemeral consumer is considered inactive and deleted"
                    />
                  )}
                  {consumer.config?.backoff && consumer.config.backoff.length > 0 && (
                    <ConfigRow
                      label="Backoff"
                      value={consumer.config.backoff.map((b: number) => formatNsDuration(b)).join(' → ')}
                      hint="Redelivery backoff intervals for failed messages"
                    />
                  )}
                  {consumer.cluster && (
                    <ConfigRow
                      label="Cluster"
                      value={`${consumer.cluster.name} (leader: ${consumer.cluster.leader})`}
                      hint="NATS cluster information and current leader node"
                    />
                  )}
                  <ConfigRow
                    label="Created"
                    value={consumer.created ? formatDateTime(consumer.created) : '-'}
                    hint="When this consumer was created"
                  />
                  {isPaused && (
                    <ConfigRow
                      label="Paused Until"
                      value={pauseUntilLabel ?? 'Unknown'}
                      hint="Message delivery stays suspended until this time"
                    />
                  )}
                </div>
                <ConsumerPriority
                  consumer={consumer}
                  onUnpin={onUnpin}
                  isUnpinning={isUnpinning}
                  unpinUnsupportedReason={readOnly ? READ_ONLY_HINT : unpinUnsupportedReason}
                />
              </div>
            </div>

            {!readOnly && (
              <div className="flex gap-2">
                {pauseUnsupportedReason ? (
                  <Tooltip content={pauseUnsupportedReason}>
                    <div className="flex gap-2">
                      <Button variant="secondary" size="sm" disabled>
                        Pause
                      </Button>
                      <Button variant="secondary" size="sm" disabled>
                        Resume
                      </Button>
                    </div>
                  </Tooltip>
                ) : (
                  <>
                    <Tooltip content={isPaused ? 'Consumer is already paused' : 'Suspend message delivery'}>
                      <Button variant="secondary" size="sm" onClick={onPause} disabled={isPaused || isPausing}>
                        Pause
                      </Button>
                    </Tooltip>
                    <Tooltip content={isPaused ? 'Resume message delivery now' : 'Consumer is not paused'}>
                      <Button variant="secondary" size="sm" onClick={onResume} disabled={!isPaused || isResuming}>
                        Resume
                      </Button>
                    </Tooltip>
                  </>
                )}
                <Tooltip content={resetUnsupportedReason ?? 'Clear the delivery state and redeliver unacknowledged messages'}>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onReset}
                    disabled={!!resetUnsupportedReason || isResetting}
                  >
                    Reset
                  </Button>
                </Tooltip>
                <Button variant="danger" size="sm" onClick={onDelete}>
                  Delete
                </Button>
              </div>
            )}
          </div>

          <div className="bg-surface-primary rounded-lg border h-fit sticky top-4">
            <div className="flex items-center justify-between px-4 py-3 border-b bg-surface-secondary">
              <h3 className="font-medium text-content-primary">Raw Configuration</h3>
              <div className="flex items-center gap-2">
                <CopyButton
                  value={() => consumerConfigToNatsCli(consumer.name, streamName, consumer.config ?? {}, consumer.paused ? consumer.pause_until : undefined)}
                  variant="button"
                  size="sm"
                  label="Copy as nats CLI"
                  successMessage="CLI copied"
                />
                <CopyButton
                  value={stringifyJson(consumer.raw ?? consumer, 2)}
                  variant="button"
                  size="sm"
                  label="Copy JSON"
                />
              </div>
            </div>
            <div className="max-h-[calc(100vh-250px)] overflow-auto">
              <JsonViewer data={consumer.raw ?? consumer} />
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
