import { useState, type ReactNode } from 'react'
import { getErrorMessage } from '@/api/errors'
import { Badge, Button, Modal, Spinner } from '@/components/ui'
import ErrorAlert from '@/components/ui/ErrorAlert'
import { useKVKeyHistory } from '@/contexts/kv'
import type { KVEntry, KVOperation } from '@/types/management'
import { decodeBase64ToBytes, decodeBase64ToText } from '@/utils/base64'
import { formatCount, formatDateTime } from '@/utils/formatters'
import { binaryLine, clip } from './valuePreview'

const OPERATION_VARIANTS = { put: 'success', delete: 'warning', purge: 'error' } as const

export function OperationBadge({ operation }: { operation: KVOperation }) {
  return (
    <Badge size="sm" variant={OPERATION_VARIANTS[operation]}>
      {operation}
    </Badge>
  )
}

/** A bucket keeps up to 64 revisions of a key, and a single one may take megabytes. */
const SHOWN_CHARS = 5_000

function RevisionValue({ entry }: { entry: KVEntry }) {
  const [isWhole, setIsWhole] = useState(false)
  const text =
    entry.decoded?.notes.status === 'complete' ? JSON.stringify(entry.decoded.data, null, 2) : decodeBase64ToText(entry.value)
  const shown = text === null ? binaryLine(decodeBase64ToBytes(entry.value)) : isWhole ? text : clip(text, SHOWN_CHARS)
  return (
    <>
      <pre className="text-xs font-mono bg-surface-secondary rounded p-2 max-h-32 overflow-auto whitespace-pre-wrap break-all">{shown}</pre>
      {text !== null && shown.length < text.length && (
        <Button size="sm" variant="link" onClick={() => setIsWhole(true)}>
          Show all {formatCount(text.length)} characters
        </Button>
      )}
    </>
  )
}

interface RevisionListProps {
  /** Oldest first, as the server gives them. */
  entries: KVEntry[]
  /** What can be done with a revision that holds a value. */
  action?: (entry: KVEntry) => ReactNode
}

export function RevisionList({ entries, action }: RevisionListProps) {
  return (
    <ul className="space-y-3">
      {[...entries].reverse().map((entry) => (
        <li key={entry.revision} className="border rounded p-3">
          <div className="flex items-center gap-2 mb-2">
            <Badge variant="default" size="sm">Rev {entry.revision}</Badge>
            <OperationBadge operation={entry.operation} />
            <span className="text-xs text-content-tertiary">{formatDateTime(entry.created)}</span>
            {entry.operation === 'put' && <span className="ml-auto">{action?.(entry)}</span>}
          </div>
          {entry.operation === 'put' ? (
            <RevisionValue entry={entry} />
          ) : (
            <p className="text-xs text-content-muted italic">{entry.operation === 'delete' ? 'Delete marker' : 'Purge marker'}</p>
          )}
        </li>
      ))}
    </ul>
  )
}

interface KeyHistoryModalProps {
  connectionId: string
  bucket: string
  name: string
  onClose: () => void
}

export function KeyHistoryModal({ connectionId, bucket, name, onClose }: KeyHistoryModalProps) {
  const { data: entries, error, refetch } = useKVKeyHistory(connectionId, bucket, name)
  return (
    <Modal isOpen onClose={onClose} title={`History: ${name}`}>
      <Modal.Body>
        {entries ? (
          <RevisionList entries={entries} />
        ) : error ? (
          <ErrorAlert message={getErrorMessage(error)} onRetry={refetch} />
        ) : (
          <div className="flex items-center justify-center p-6">
            <Spinner size="md" />
          </div>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      </Modal.Footer>
    </Modal>
  )
}
