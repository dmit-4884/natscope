import { Link } from 'react-router-dom'
import { Button } from '@/components/ui'
import { useConnectionPaths } from '@/contexts/connection'
import type { UploadState } from '@/contexts/objects'
import { formatBytes } from '@/utils/formatters'

interface UploadStatusProps {
  upload: UploadState
  /** Whether the file goes to the store on the screen. */
  isHere: boolean
  onCancel: () => void
}

/** How far the upload of this tab is. */
export function UploadStatus({ upload, isHere, onCancel }: UploadStatusProps) {
  const paths = useConnectionPaths()
  const { file, bucket, phase } = upload
  const isRunning = phase === 'running'
  const percent = isRunning && file.size > 0 ? Math.floor((upload.sent / file.size) * 100) : 0
  return (
    <div className="space-y-1 border-b bg-accent-light p-3 text-xs text-content-secondary" data-testid="upload-status">
      <p className="truncate font-medium text-content-primary" title={file.name}>
        {isRunning ? 'Uploading' : 'Not uploaded yet:'} {file.name}
      </p>
      {!isHere && (
        <p className="truncate">
          to <Link to={paths.objectBucket(bucket)} className="text-accent hover:text-accent-text">{bucket}</Link>
        </p>
      )}
      {isRunning && (
        <>
          <div
            role="progressbar"
            aria-label={`Upload of ${file.name}`}
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-1.5 overflow-hidden rounded-full bg-surface-hover"
          >
            <div className="h-full bg-accent" style={{ width: `${percent}%` }} />
          </div>
          <div className="flex min-h-7 items-center justify-between gap-2">
            <span className="tabular-nums">
              {upload.isStoring ? `All ${formatBytes(file.size)} sent, storing…` : `${formatBytes(upload.sent)} of ${formatBytes(file.size)} (${percent}%)`}
            </span>
            {!upload.isStoring && (
              <Button size="sm" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            )}
          </div>
        </>
      )}
      {!isRunning && !isHere && <p>The store holds another version. Open it to decide.</p>}
    </div>
  )
}
