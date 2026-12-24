import Tooltip from '@/components/common/Tooltip'
import type { MappingItem, MappingHealthInfo } from '@/contexts/mappings'
import { shadowOf } from '@/shared/domain/resolveMapping'
import { Badge, Button, ClipboardIcon, DataTable, EmptyState, PlusIcon, RowActionButton, WarningIcon, type DataTableColumn } from '@/components/ui'
import { MappingHealthBadge } from './MappingHealthBadge'
import { FRAMING_LABELS } from './framingLabels'

const MAPPINGS_ICON = <ClipboardIcon className="w-full h-full" />

function isSpecificSubject(pattern: string): boolean {
  const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
  return uuidPattern.test(pattern)
}

interface Props {
  items: MappingItem[]
  /** Every mapping, the ones a search leaves out included. */
  all: MappingItem[]
  healthById: Map<string, MappingHealthInfo>
  isHealthUnknown: boolean
  sourceNamesById: Map<string, string>
  onEdit: (item: MappingItem) => void
  onDelete: (item: MappingItem) => void
  onAdd?: () => void
}

export function MappingTable({ items, all, healthById, isHealthUnknown, sourceNamesById, onEdit, onDelete, onAdd }: Props) {
  const isFiltered = all.length > 0
  if (items.length === 0) {
    return (
      <EmptyState
        icon={MAPPINGS_ICON}
        title={isFiltered ? 'No mappings match your search' : 'No mappings configured'}
        description={isFiltered ? undefined : 'Add your first mapping to start decoding messages by subject pattern.'}
        action={
          isFiltered || !onAdd ? undefined : (
            <Button onClick={onAdd} icon={<PlusIcon />}>
              Add mapping
            </Button>
          )
        }
      />
    )
  }

  const columns: DataTableColumn<MappingItem>[] = [
    {
      key: 'pattern',
      header: 'Subject Pattern',
      width: 'w-[28%]',
      render: (item) => (
        <div className="flex items-center gap-2 min-w-0">
          <code
            className="text-xs font-mono text-content-primary bg-surface-tertiary px-2 py-1 rounded truncate"
            title={item.pattern}
          >
            {item.pattern}
          </code>
          {isSpecificSubject(item.pattern) && (
            <span
              className="text-xs text-status-warning-text shrink-0"
              title="This looks like a specific subject, not a wildcard pattern."
            >
              <WarningIcon className="w-3.5 h-3.5" />
            </span>
          )}
          {shadowOf(item, all) && (
            <Tooltip content="Another source maps the same pattern, and that mapping was created first. Of equal patterns the first one decodes.">
              <Badge size="sm" variant="warning" className="shrink-0" data-testid="mapping-unused">
                Not used
              </Badge>
            </Tooltip>
          )}
        </div>
      ),
    },
    {
      key: 'messageType',
      header: 'Proto Type',
      width: 'w-[34%]',
      from: 480,
      render: (item) => (
        <div className="flex items-center gap-2 min-w-0">
          <span className="block text-xs text-accent-text font-mono truncate" title={item.messageType}>
            {item.messageType}
          </span>
          {item.framing.kind !== 'none' && (
            <Badge size="sm" className="shrink-0" data-testid="mapping-framing">
              {FRAMING_LABELS[item.framing.kind]}
              {item.framing.kind === 'confluent' && ` #${item.framing.schemaId}`}
            </Badge>
          )}
          {item.pinnedFingerprint && (
            <Badge
              size="sm"
              variant="primary"
              className="shrink-0"
              title={`Decodes with schema ${item.pinnedFingerprint}, not the source's active one`}
              data-testid="mapping-pin"
            >
              Pinned
            </Badge>
          )}
        </div>
      ),
    },
    {
      key: 'source',
      header: 'Source',
      width: 'w-[14%]',
      from: 720,
      render: (item) => {
        const sourceName = sourceNamesById.get(item.sourceId)
        const sourceDeleted = healthById.get(item.id)?.health === 'source_missing'
        return (
          <span
            className={`inline-flex items-center px-2 py-0.5 text-xs rounded border truncate max-w-full ${
              sourceName
                ? 'bg-surface-secondary text-content-secondary border-border'
                : sourceDeleted
                  ? 'bg-status-error-bg text-status-error-text border-status-error-border italic'
                  : 'bg-surface-secondary text-content-tertiary border-border'
            }`}
            title={`Source ID: ${item.sourceId}${sourceDeleted ? ' (deleted)' : ''}`}
          >
            {sourceName ?? (sourceDeleted ? '(deleted source)' : item.sourceId)}
          </span>
        )
      },
    },
    {
      key: 'health',
      header: 'Health',
      width: 'w-[16%]',
      from: 600,
      render: (item) => <MappingHealthBadge info={healthById.get(item.id)} isUnknown={isHealthUnknown} />,
    },
  ]

  return (
    <DataTable
      className="table-fixed"
      columns={columns}
      items={items}
      rowKey={(item) => item.id}
      rowClassName={(item) => (isSpecificSubject(item.pattern) ? 'bg-status-warning-bg' : '')}
      rowActions={(item) => (
        <>
          <RowActionButton kind="edit" onClick={() => onEdit(item)} label={`Edit mapping ${item.pattern}`} />
          <RowActionButton kind="delete" onClick={() => onDelete(item)} label={`Delete mapping ${item.pattern}`} />
        </>
      )}
    />
  )
}
