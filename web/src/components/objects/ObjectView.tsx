import { useMemo, useState, type MouseEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { getErrorMessage } from '@/api/errors'
import { checkObject, objectDownloadUrl } from '@/api/objectTransfer'
import { Button, buttonClassName, DownloadIcon, QueryErrorState, Spinner } from '@/components/ui'
import { objectKeys, useObjectContent } from '@/contexts/objects'
import type { ObjectInfo } from '@/types/management'
import { decodeBase64ToText } from '@/utils/base64'
import { isPlainClick } from '@/utils/clicks'
import { downloadFrom } from '@/utils/download'
import { formatBytes, formatDateTime } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import { toast } from '@/utils/toast'

const PREVIEW_LIMIT_BYTES = 100_000

interface ObjectViewProps {
  connectionId: string
  bucket: string
  object: ObjectInfo
  /** Undefined where objects cannot be deleted. */
  onDelete?: () => void
}

export function ObjectView({ connectionId, bucket, object, onDelete }: ObjectViewProps) {
  return (
    <>
      <div className="p-4 border-b bg-surface-secondary">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h2 className="break-all font-semibold text-content-primary">{object.name}</h2>
            <p className="text-sm text-content-tertiary mt-1">
              {formatBytes(object.size)} | {plural(object.chunks, 'chunk')} | Modified: {formatDateTime(object.mod_time)}
            </p>
          </div>
          <div className="flex gap-2">
            <DownloadLink connectionId={connectionId} bucket={bucket} object={object} />
            {onDelete && (
              <Button variant="danger" size="sm" onClick={onDelete}>
                Delete
              </Button>
            )}
          </div>
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-auto p-4">
        <Preview connectionId={connectionId} bucket={bucket} object={object} />
      </div>
      {object.description && (
        <div className="max-h-32 shrink-0 overflow-y-auto border-t bg-surface-secondary p-3" data-testid="object-description">
          <p className="whitespace-pre-wrap break-words text-sm text-content-secondary">{object.description}</p>
        </div>
      )}
    </>
  )
}

type VersionProps = Omit<ObjectViewProps, 'onDelete'>

/** The browser saves the file itself and tells nobody why it could not, so the page looks at the object first. */
function DownloadLink({ connectionId, bucket, object: { name, nuid } }: VersionProps) {
  const queryClient = useQueryClient()
  const [isChecking, setIsChecking] = useState(false)
  const address = { connectionId, bucket, name }
  const url = objectDownloadUrl(address)

  const download = async (event: MouseEvent) => {
    if (!isPlainClick(event)) return
    event.preventDefault()
    if (isChecking) return
    setIsChecking(true)
    try {
      const state = await checkObject(address, nuid)
      if (state === 'ready') {
        downloadFrom(url, name)
        return
      }
      void queryClient.invalidateQueries({ queryKey: objectKeys.list(connectionId, bucket) })
      if (state === 'gone') toast.error(`Nothing was downloaded: ${name} is no longer in the store`)
      else toast.warning(`Nothing was downloaded: ${name} was replaced after you opened it. The page shows the new version now, so download it again if you want that one`)
    } catch (error) {
      toast.error(`Cannot download ${name}: ${getErrorMessage(error)}`)
    } finally {
      setIsChecking(false)
    }
  }

  return (
    <a href={url} download={name} onClick={(event) => void download(event)} aria-busy={isChecking || undefined} className={buttonClassName('secondary', 'sm')}>
      <DownloadIcon className="w-4 h-4 mr-1" />
      Download
    </a>
  )
}

function Preview({ connectionId, bucket, object }: VersionProps) {
  const isTooLarge = object.size > PREVIEW_LIMIT_BYTES
  const { data, error, refetch } = useObjectContent(connectionId, bucket, isTooLarge ? null : object)
  const text = useMemo(() => (data === undefined ? undefined : decodeBase64ToText(data)), [data])

  if (!isTooLarge && typeof text === 'string') {
    return (
      <pre className="w-full h-full p-3 font-mono text-sm border border-border-strong rounded bg-surface-secondary overflow-auto whitespace-pre-wrap">
        {text}
      </pre>
    )
  }
  if (!isTooLarge && error) return <QueryErrorState error={error} title="Could not read the content" onRetry={() => void refetch()} />
  return (
    <div className="flex items-center justify-center h-full text-center text-sm text-content-tertiary">
      {isTooLarge ? (
        `Too large to preview; objects up to ${formatBytes(PREVIEW_LIMIT_BYTES)} show their text here. Download it to view.`
      ) : text === undefined ? (
        <Spinner size="lg" />
      ) : (
        <div>
          <p>Binary content - download to view</p>
          <p className="text-xs text-content-muted mt-1">Digest: {object.digest}</p>
        </div>
      )}
    </div>
  )
}
