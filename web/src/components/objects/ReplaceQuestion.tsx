import { ConnectionConfirm } from '@/components/connections/ConnectionConfirm'
import type { UploadState } from '@/contexts/objects'
import { formatBytes, formatDateTime } from '@/utils/formatters'

interface ReplaceQuestionProps {
  upload: Extract<UploadState, { phase: 'question' }>
  onCancel: () => void
  onReplace: () => void
}

/** Asks whether an upload may take the place of the version in the store. */
export function ReplaceQuestion({ upload: { file, current, isNews, description }, onCancel, onReplace }: ReplaceQuestionProps) {
  return (
    <ConnectionConfirm
      isOpen
      title="Replace Object"
      description={
        <span>
          {isNews && 'Nothing was uploaded: somebody stored another version in the meantime. '}
          The store holds <strong className="break-all">{file.name}</strong> {isNews ? 'now' : 'already'} ({formatBytes(current.size)},{' '}
          {formatDateTime(current.mod_time)}). Uploading your file ({formatBytes(file.size)}) replaces its content, and an object
          store keeps no older versions.{' '}
          {description ? 'Its headers stay, and it takes the description you typed.' : 'Its description and headers stay.'}
        </span>
      }
      confirmLabel="Replace Object"
      onCancel={onCancel}
      // The dialog closes at once: the upload shows its progress on the page and can be canceled there.
      onConfirm={onReplace}
    />
  )
}
