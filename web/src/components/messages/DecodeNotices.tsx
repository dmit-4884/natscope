import type { DecodeIssue, DecodeIssueKind, DecodeNotes } from '@/types/decode'
import { Alert } from '@/components/ui'
import { formatBytes } from '@/utils/formatters'
import { plural } from '@/utils/plural'

const MAX_LISTED = 5

interface Props {
  notes: DecodeNotes | null
  messageType: string
  totalBytes: number
  /** Why the payload stops decoding. */
  error?: string | null
}

const unknownField = (f: DecodeIssue) => `#${f.number} (${f.wireType})${f.path ? ` in ${f.path}` : ''}`

function IssueList({ issues }: { issues: DecodeIssue[] }) {
  const listed = issues.slice(0, MAX_LISTED)
  const more = issues.length - listed.length
  return (
    <ul className="mt-1 font-mono text-xs break-words">
      {listed.map((issue, i) => (
        <li key={i}>{issue.kind === 'unknown_field' ? unknownField(issue) : `${issue.path || 'value'}: ${issue.detail}`}</li>
      ))}
      {more > 0 && <li>and {more} more</li>}
    </ul>
  )
}

/** Tells what the decoded form of a payload lacks, next to that form. */
export function DecodeNotices({ notes, messageType, totalBytes, error }: Props) {
  if (!notes) return null
  const of = (kind: DecodeIssueKind) => notes.issues.filter((i) => i.kind === kind)
  const unknown = of('unknown_field')
  const wrongType = of('wrong_type')
  const invalid = of('invalid_value')
  const unresolved = of('unresolved_any')
  const unlisted = notes.issueCount - notes.issues.length
  const type = <code>{messageType}</code>

  return (
    <div className="mt-2 space-y-2">
      {notes.status === 'complete' && totalBytes === 0 && (
        <Alert variant="info" title="The payload is empty" data-testid="decode-empty">
          An empty payload is a {type} message with no field set, so each field below shows its default value.
        </Alert>
      )}
      {error && (
        <Alert
          variant="warning"
          title={notes.validBytes > 0 ? `Decoded the first ${formatBytes(notes.validBytes)} of ${formatBytes(totalBytes)}` : 'The payload breaks'}
          data-testid="decode-partial"
        >
          The rest does not decode as {type}; the Wire tab shows where it breaks.
          <span className="block mt-1 font-mono text-xs break-words">{error}</span>
        </Alert>
      )}
      {invalid.length > 0 && (
        <Alert variant="warning" title={`${plural(invalid.length, 'value')} outside the rules of its type`} data-testid="decode-invalid">
          The other fields are read as usual.
          <IssueList issues={invalid} />
        </Alert>
      )}
      {wrongType.length > 0 && (
        <Alert variant="warning" title={`${plural(wrongType.length, 'field')} written with another type`} data-testid="decode-wrong-type">
          The schema declares another type than the producer used, so the value is not read. The Wire tab shows it.
          <IssueList issues={wrongType} />
        </Alert>
      )}
      {unresolved.length > 0 && (
        <Alert variant="warning" title={`${plural(unresolved.length, 'type')} missing from the schemas`} data-testid="decode-unresolved">
          Add the proto source that defines the type to read what is inside.
          <IssueList issues={unresolved} />
        </Alert>
      )}
      {unknown.length > 0 && (
        <Alert variant="info" title={`${plural(unknown.length, 'field')} not in the schema`} data-testid="decode-unknown">
          The payload carries fields {type} does not declare; the producer may use a newer schema. The Wire tab shows their values.
          <IssueList issues={unknown} />
        </Alert>
      )}
      {unlisted > 0 && <p className="text-xs text-content-tertiary">{plural(unlisted, 'more value')} did not decode either.</p>}
    </div>
  )
}
