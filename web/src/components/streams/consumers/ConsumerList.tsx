import { Link } from 'react-router-dom'
import { Button, Badge, Spinner, EmptyState, QueryErrorState, SearchInput, PlusIcon, RefreshIcon, UsersIcon } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import { isPlainClick } from '@/utils/clicks'
import { formatCount, formatTime } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import type { ConsumerInfo } from '@/types/nats'
import { useConnectionPaths } from '@/contexts/connection'
import { ConsumerStatus } from './ConsumerStatus'
import { consumerKind, type ConsumerIssue } from './consumerHealth'
import { getFilterSubjectsArray } from './consumerUtils'

const filterText = (consumer: ConsumerInfo) => getFilterSubjectsArray(consumer).join(', ')

const CONSUMER_ICON = <UsersIcon className="w-full h-full" />

interface Props {
  streamName: string
  consumers: ConsumerInfo[]
  selectedName: string | null
  searchQuery: string
  onSearchChange: (value: string) => void
  isLoading: boolean
  isFetching: boolean
  error?: unknown
  /** The list never loaded, so nobody knows how many consumers there are. */
  isMissing?: boolean
  onRefetch: () => void
  onSelect: (consumer: ConsumerInfo) => void
  onCreate?: () => void
  issues?: Record<string, ConsumerIssue[]>
  /** The details are open: phones show them instead of the list. */
  detailOpen?: boolean
  /** When the list was read; 0 before that. */
  readAt: number
}

export function ConsumerList({
  streamName,
  consumers,
  selectedName,
  searchQuery,
  onSearchChange,
  isLoading,
  isFetching,
  error,
  isMissing = false,
  onRefetch,
  onSelect,
  onCreate,
  issues,
  detailOpen = false,
  readAt,
}: Props) {
  const paths = useConnectionPaths()
  const filtered = consumers.filter((c) => c.name.toLowerCase().includes(searchQuery.toLowerCase()))

  return (
    <div className={`w-full border-r bg-surface-primary flex-col min-h-0 md:flex md:w-72 md:shrink-0 ${detailOpen ? 'hidden' : 'flex'}`}>
      <div className="p-3 border-b">
        <SearchInput
          placeholder="Search consumers..."
          value={searchQuery}
          onChange={onSearchChange}
          debounce={200}
          size="sm"
          className="mb-2"
        />
        <div className="flex items-center justify-between">
          <span className="text-xs text-content-tertiary">
            {isLoading || isMissing ? '' : plural(filtered.length, 'consumer', undefined, formatCount)}
            {readAt > 0 && <span className="text-content-muted"> · {formatTime(readAt)}</span>}
          </span>
          <div className="flex items-center gap-1">
            <Tooltip content="Refresh">
              <Button variant="ghost" size="sm" onClick={onRefetch} disabled={isFetching} aria-label="Refresh">
                <RefreshIcon className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} />
              </Button>
            </Tooltip>
            {onCreate && (
              <Button variant="ghost" size="sm" onClick={onCreate}>
                <PlusIcon className="w-4 h-4 mr-1" />
                New
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        {isLoading ? (
          <div className="flex items-center justify-center p-4">
            <Spinner size="sm" />
          </div>
        ) : isMissing ? (
          <QueryErrorState error={error} onRetry={onRefetch} />
        ) : (
          filtered.map((consumer) => (
            <Link
              key={consumer.name}
              to={paths.stream(streamName, 'consumers', { consumer: consumer.name })}
              aria-current={selectedName === consumer.name ? 'true' : undefined}
              className={`block w-full text-left p-3 border-b cursor-pointer hover:bg-surface-secondary ${
                selectedName === consumer.name ? 'bg-accent-light' : ''
              }`}
              onClick={(event) => {
                if (!isPlainClick(event)) return
                event.preventDefault()
                onSelect(consumer)
              }}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="font-medium text-sm truncate" title={consumer.name}>{consumer.name}</span>
                <div className="flex gap-1 shrink-0">
                  {consumer.config?.durable_name ? (
                    <Badge variant="default" size="sm">
                      Durable
                    </Badge>
                  ) : (
                    <Badge variant="default" size="sm">
                      Ephemeral
                    </Badge>
                  )}
                  {consumerKind(consumer) === 'push' && (
                    <Badge variant="primary" size="sm">
                      Push
                    </Badge>
                  )}
                  {consumer.paused && (
                    <Badge variant="warning" size="sm">
                      Paused
                    </Badge>
                  )}
                </div>
              </div>
              <div className="text-xs text-content-tertiary flex gap-3">
                <span>{formatCount(consumer.num_pending)} pending</span>
                <span>{formatCount(consumer.num_ack_pending)} unacked</span>
              </div>
              {filterText(consumer) && (
                <div className="text-xs text-content-muted mt-1 truncate font-mono" title={filterText(consumer)}>
                  {filterText(consumer)}
                </div>
              )}
              {issues?.[consumer.name]?.length ? (
                <div className="mt-1.5">
                  <ConsumerStatus issues={issues[consumer.name]} state="warning" limit={1} />
                </div>
              ) : null}
            </Link>
          ))
        )}

        {!isLoading && !isMissing && filtered.length === 0 && (
          <EmptyState
            size="sm"
            icon={CONSUMER_ICON}
            title={searchQuery ? 'No consumers match your search' : 'No consumers'}
            description={searchQuery ? undefined : 'Add a consumer to start delivering messages.'}
          />
        )}
      </div>
    </div>
  )
}
