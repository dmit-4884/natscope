import { Button, CopyButton, PencilIcon, RefreshIcon } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import { durationText } from '@/utils/duration'
import { formatBytes, formatCount, formatDateTime } from '@/utils/formatters'
import { stringifyJson } from '@/utils/json'
import type { StreamConfig, StreamDetail } from '@/types/nats'
import JsonViewer from '@/components/common/JsonViewer'
import { fieldKeys, isSet, showSetting, type FieldKey } from '@/components/common/forms/fields'
import { streamConfigToNatsCli } from '../natsCli'
import { ConfigRow, StatCard } from '../ConfigStats'
import { Flag, ReplicaBadge } from './streamConfigHelpers'
import { STREAM_FIELDS } from './streamFields'

const RESTRICTIONS: ReadonlySet<string> = new Set(['sealed', 'deny_delete', 'deny_purge'])

interface Props {
  streamDetail: StreamDetail
  isFetching: boolean
  onRefetch: () => void
  onStartEdit: () => void
  onPurge: () => void
  onSeal: () => void
  onDelete: () => void
  readOnly?: boolean
}

export function StreamConfigView({
  streamDetail,
  isFetching,
  onRefetch,
  onStartEdit,
  onPurge,
  onSeal,
  onDelete,
  readOnly = false,
}: Props) {
  const isSealed = streamDetail.config?.sealed
  const { mirror, republish, subject_transform: subjectTransform, consumer_limits: consumerLimits, placement } = streamDetail.config
  const sources = streamDetail.config.sources ?? []
  const { config } = streamDetail
  const flags = fieldKeys(STREAM_FIELDS).filter((key) => STREAM_FIELDS[key].kind === 'flag' && config[key])
  const row = (key: FieldKey<StreamConfig>) => (
    <ConfigRow key={key} label={STREAM_FIELDS[key].label} value={showSetting(STREAM_FIELDS[key], config[key])} hint={STREAM_FIELDS[key].help} />
  )
  const setRows = (...keys: FieldKey<StreamConfig>[]) => keys.filter((key) => isSet(STREAM_FIELDS[key], config[key])).map(row)
  const isIn = (section: string) => (key: FieldKey<StreamConfig>) => STREAM_FIELDS[key].section === section && STREAM_FIELDS[key].kind !== 'flag'
  const advanced = setRows(...fieldKeys(STREAM_FIELDS).filter(isIn('advanced')))

  return (
    <div className="p-4">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,30rem),1fr))] gap-4 items-start">
        <div className="flex min-w-0 flex-col gap-4">
          {/* Stats cards */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(7.5rem,1fr))] gap-3">
            <StatCard label="Messages" value={formatCount(streamDetail.messages)} hint="Total number of messages stored in the stream" />
            <StatCard label="Size" value={formatBytes(streamDetail.bytes)} hint="Total size of all messages in the stream" />
            <StatCard label="Consumers" value={String(streamDetail.consumer_count)} hint="Number of consumers attached to this stream" />
            <StatCard label="Subjects" value={String(streamDetail.subjects?.length || 0)} hint="Number of subject patterns this stream listens to" />
          </div>

          {/* Configuration block */}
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
                  <Button variant="secondary" size="sm" onClick={onStartEdit}>
                    <PencilIcon className="w-4 h-4 mr-1.5" />
                    Edit
                  </Button>
                )}
              </div>
            </div>
            <div className="p-4">
              {/* Subjects */}
              <div className="mb-4 pb-4 border-b">
                <div className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">Subjects</div>
                {streamDetail.subjects.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {streamDetail.subjects.map((subject: string, idx: number) => (
                      <span key={idx} className="max-w-full break-all px-2 py-1 bg-accent-light text-accent-text text-xs font-mono rounded">
                        {subject}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-content-tertiary">
                    {mirror
                      ? 'None — a mirror stream replicates its source instead of listening on subjects.'
                      : 'None'}
                  </p>
                )}
              </div>

              {(mirror || sources.length > 0) && (
                <div className="mb-4 pb-4 border-b">
                  <div className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">Mirror & Sources</div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-1">
                    {mirror && (
                      <ConfigRow
                        label="Mirror Of"
                        value={mirror.name}
                        hint="This stream mirrors the named stream; its messages are replicated, not published directly"
                      />
                    )}
                    {mirror?.filter_subject && (
                      <ConfigRow label="Mirror Filter" value={mirror.filter_subject} hint="Only source messages matching this subject are mirrored" />
                    )}
                    {!!mirror?.opt_start_seq && (
                      <ConfigRow label="Mirror Start Seq" value={formatCount(mirror.opt_start_seq)} hint="Source sequence the mirror started from" />
                    )}
                    {mirror?.external?.api && (
                      <ConfigRow label="Mirror External API" value={mirror.external.api} hint="API prefix of the external account the source lives in" />
                    )}
                    {sources.map((source, idx) => (
                      <ConfigRow
                        key={`${source.name}-${idx}`}
                        label={`Source ${idx + 1}`}
                        value={source.filter_subject ? `${source.name} (${source.filter_subject})` : source.name}
                        hint="Upstream stream aggregated into this one"
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* General */}
              <div className="mb-4 pb-4 border-b">
                <div className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">General</div>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-1">
                  <ConfigRow label="Stream Name" value={streamDetail.name} />
                  <ConfigRow
                    label="Created"
                    value={formatDateTime(streamDetail.created)}
                    hint="When this stream was created"
                  />
                </div>
                {streamDetail.description && (
                  <div className="py-2">
                    <div className="text-sm text-content-tertiary">Description</div>
                    <p tabIndex={0} className="mt-1 max-h-40 overflow-auto text-sm text-content-primary whitespace-pre-wrap break-words" data-testid="stream-description">{streamDetail.description}</p>
                  </div>
                )}
              </div>

              <div className="mb-4 pb-4 border-b">
                  <div className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">Storage & Retention</div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-1">{fieldKeys(STREAM_FIELDS).filter(isIn('retention')).map(row)}</div>
                </div>

              <div className="mb-4 pb-4 border-b">
                  <div className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">Limits</div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-1">{fieldKeys(STREAM_FIELDS).filter(isIn('limits')).map(row)}</div>
                </div>

              {advanced.length > 0 && (
                <div className="mb-4 pb-4 border-b">
                  <div className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">Advanced</div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-1">{advanced}</div>
                </div>
              )}

              {placement && (
                <div className="mb-4 pb-4 border-b">
                  <div className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">Placement</div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-1">
                    {placement?.cluster && <ConfigRow label="Cluster" value={placement.cluster} hint="The stream stays on this cluster" />}
                    {placement?.tags && <ConfigRow label="Server Tags" value={placement.tags.join(', ')} hint="The stream stays on servers with these tags" />}
                  </div>
                </div>
              )}

              {flags.length > 0 && (
                <div className="mb-4 pb-4 border-b">
                  <div className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">Features</div>
                  <div className="flex flex-wrap gap-2">
                    {flags.map((key) => (
                      <Flag key={key} label={STREAM_FIELDS[key].label} color={RESTRICTIONS.has(key) ? 'red' : 'green'} hint={STREAM_FIELDS[key].help} />
                    ))}
                  </div>
                </div>
              )}

              {(republish || subjectTransform) && (
                <div className="mb-4 pb-4 border-b">
                  <div className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">Republish & Transforms</div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-1">
                    {republish && (
                      <ConfigRow
                        label="Republish"
                        value={`${republish.src} → ${republish.dest}`}
                        hint="Stored messages whose subject matches the source are republished to the destination subject"
                      />
                    )}
                    {republish?.headers_only && (
                      <ConfigRow label="Republish Headers Only" value="Enabled" hint="Republished messages carry headers without the payload" />
                    )}
                    {subjectTransform && (
                      <ConfigRow
                        label="Subject Transform"
                        value={`${subjectTransform.src} → ${subjectTransform.dest}`}
                        hint="Subjects are rewritten with this mapping before messages are stored"
                      />
                    )}
                  </div>
                </div>
              )}

              {consumerLimits && (
                <div className="mb-4 pb-4 border-b">
                  <div className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">Consumer Limits</div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-1">
                    {consumerLimits.inactive_threshold != null && (
                      <ConfigRow
                        label="Default Inactive Threshold"
                        value={durationText(consumerLimits.inactive_threshold)}
                        hint="Default idle time after which consumers on this stream are removed"
                      />
                    )}
                    {consumerLimits.max_ack_pending != null && (
                      <ConfigRow
                        label="Default Max Ack Pending"
                        value={formatCount(consumerLimits.max_ack_pending)}
                        hint="Default limit on unacknowledged messages for consumers on this stream"
                      />
                    )}
                  </div>
                </div>
              )}

              {/* State */}
              {streamDetail.state && (
                <div className={streamDetail.cluster || config.metadata ? 'mb-4 pb-4 border-b' : ''}>
                  <div className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">State</div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-1">
                    <ConfigRow label="First Sequence" value={String(streamDetail.state.first_seq)} hint="Sequence number of the first message in the stream" />
                    <ConfigRow label="Last Sequence" value={String(streamDetail.state.last_seq)} hint="Sequence number of the last message in the stream" />
                    <ConfigRow
                      label="First Message"
                      value={streamDetail.state.first_ts > 0 ? formatDateTime(streamDetail.state.first_ts) : '—'}
                      hint="Timestamp of the first message"
                    />
                    <ConfigRow
                      label="Last Message"
                      value={streamDetail.state.last_ts > 0 ? formatDateTime(streamDetail.state.last_ts) : '—'}
                      hint="Timestamp of the last message"
                    />
                  </div>
                </div>
              )}

              {/* Cluster */}
              {streamDetail.cluster && (
                <div className={config.metadata ? 'mb-4 pb-4 border-b' : ''}>
                  <div className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">Cluster</div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-1">
                    {streamDetail.cluster.name && <ConfigRow label="Cluster" value={streamDetail.cluster.name} hint="Name of the NATS cluster" />}
                    {streamDetail.cluster.leader && <ConfigRow label="Leader" value={streamDetail.cluster.leader} hint="Current leader node for this stream" />}
                  </div>
                  {streamDetail.cluster.replicas && streamDetail.cluster.replicas.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-gray-100">
                      <div className="text-xs text-content-tertiary mb-2">Replicas</div>
                      <div className="flex flex-wrap gap-2">
                        {streamDetail.cluster.replicas.map((replica) => (
                          <ReplicaBadge key={replica.name} replica={replica} />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Metadata */}
              {config.metadata && (
                <div>
                  <div className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2">Metadata</div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-1">
                    {Object.entries(config.metadata).map(([key, value]) => (
                      <ConfigRow key={key} label={key} value={value} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Actions */}
          {!readOnly && (
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={onPurge} disabled={isSealed}>
                Purge
              </Button>
              {!isSealed && (
                <Button variant="secondary" size="sm" onClick={onSeal}>
                  Seal
                </Button>
              )}
              <Button variant="danger" size="sm" onClick={onDelete}>
                Delete
              </Button>
            </div>
          )}
        </div>

        {/* Raw JSON */}
        <div className="bg-surface-primary rounded-lg border h-fit min-w-0 sticky top-4">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b bg-surface-secondary">
            <h3 className="font-medium text-content-primary">Raw Configuration</h3>
            <div className="flex items-center gap-2">
              <CopyButton
                value={() =>
                  streamConfigToNatsCli(config, streamDetail.raw?.config as Record<string, unknown> | undefined)
                }
                variant="button"
                size="sm"
                label="Copy as nats CLI"
                successMessage="CLI copied"
              />
              <CopyButton
                value={stringifyJson(streamDetail.raw ?? streamDetail, 2)}
                variant="button"
                size="sm"
                label="Copy JSON"
              />
            </div>
          </div>
          <div className="max-h-[calc(100vh-250px)] overflow-auto">
            <JsonViewer data={streamDetail.raw ?? streamDetail} />
          </div>
        </div>
      </div>
    </div>
  )
}
