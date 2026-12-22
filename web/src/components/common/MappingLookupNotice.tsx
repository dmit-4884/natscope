import { getErrorMessage } from '@/api/errors'
import { Alert, Button } from '@/components/ui'

interface Props {
  error: unknown
  onRetry: () => void
  /** Sends the payload without looking for a type. */
  onSendRaw?: () => void
}

/** Shown where a payload would be encoded by its subject mapping and the mappings did not load. */
export function MappingLookupNotice({ error, onRetry, onSendRaw }: Props) {
  return (
    <Alert variant="warning" title="The subject mappings did not load" data-testid="mapping-lookup-failed">
      <p>
        Without them Natscope cannot tell whether this subject takes Protobuf.
        {error ? ` ${getErrorMessage(error)}` : ''}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={onRetry}>
          Retry
        </Button>
        {onSendRaw && (
          <Button size="sm" variant="ghost" onClick={onSendRaw}>
            Send as typed
          </Button>
        )}
      </div>
    </Alert>
  )
}
