import { Alert } from '@/components/ui'
import type { EditState } from '@/hooks/useRebasedEdit'
import { formatDateTime } from '@/utils/formatters'

interface Props {
  edit: EditState
  /** What is edited, such as "stream". */
  noun: string
  /** Whether the draft differs from the configuration. */
  hasChanges: boolean
  labelOf?: (field: string) => string
}

const asWords = (field: string) => field.replace(/_/g, ' ')

/** Tells an edit that waited for the user from a new one, and what somebody else changed in the meantime. */
export function EditNotice({ edit, noun, hasChanges, labelOf = asWords }: Props) {
  const resumed = edit.resumedAt !== null && hasChanges
  if (!resumed && edit.changed.length === 0) return null
  const list = (fields: string[]) => fields.map(labelOf).join(', ')
  return (
    <Alert variant={edit.contested.length > 0 ? 'warning' : 'info'} data-testid="edit-notice">
      {resumed && <p>You are back in an edit from {formatDateTime(edit.resumedAt!)} that was not saved. Cancel drops it.</p>}
      {edit.changed.length > 0 && (
        <p>
          The {noun} was changed outside this form: <strong>{list(edit.changed)}</strong>.{' '}
          {edit.isWaiting
            ? 'The new values appear in the fields you did not touch once the mistake below is fixed.'
            : 'Fields you did not touch show the new values.'}
        </p>
      )}
      {edit.merged.length > 0 && !edit.isWaiting && (
        <p>
          <strong>{list(edit.merged)}</strong> now holds what they changed along with your entries.
        </p>
      )}
      {edit.contested.length > 0 && (
        <p>
          You changed <strong>{list(edit.contested)}</strong> too. Saving replaces the new value with yours.
        </p>
      )}
    </Alert>
  )
}
