import { useState, useEffect, useMemo, useRef } from 'react'
import { useParams, useNavigate, useOutletContext } from 'react-router-dom'
import { useConnectionPolicy, useConnectionPaths } from '@/contexts/connection'
import type { ObjectBucketInfo, ObjectInfo } from '@/types/management'
import {
  useObjectBuckets,
  useDeleteObjectBucket,
  useSealObjectBucket,
  useObjects,
  useObject,
  useUploadObject,
  useDeleteObject,
} from '@/contexts/objects'
import { objectDownloadUrl } from '@/api/objectTransfer'
import { getErrorMessage } from '@/api/errors'
import { decodeBase64ToBytes } from '@/utils/base64'
import { plural } from '@/utils/plural'
import { toast } from '@/utils/toast'
import { formatBytes, formatDateTime } from '@/utils/formatters'
import { useConfirmation } from '@/contexts/settings'
import { Button, Input, Badge, QueryErrorState, Spinner, CloseIcon, OverflowMenu, buttonClassName, type DestructiveConfirmProps } from '@/components/ui'
import { ConnectionConfirm } from '@/components/connections/ConnectionConfirm'
import { BackToList } from '@/components/common/BackToList'
import type { ConnectionOutletContext } from '@/components/common/ConnectedLayout'
import Tooltip from '@/components/common/Tooltip'

const PREVIEW_LIMIT_BYTES = 100_000

type ObjectConfirmAction =
  | { type: 'delete-bucket' | 'seal-bucket' | 'delete-object'; name: string }
  | {
      type: 'replace-object'
      name: string
      file: File
      /** The version the user agrees to lose. The server refuses to replace any other. */
      current: ObjectInfo
      /** The description typed for the upload. */
      description: string
      /** Why the user is asked once more: the store held another version by then, or the answer to the upload was lost. */
      again?: 'conflict' | 'interrupted'
    }

type ConfirmCopy = Pick<DestructiveConfirmProps, 'title' | 'description' | 'confirmLabel' | 'tone' | 'requireTypedName'>

function confirmCopy(action: ObjectConfirmAction, bucket: ObjectBucketInfo | null): ConfirmCopy {
  const name = <strong className="break-all">{action.name}</strong>
  switch (action.type) {
    case 'delete-bucket':
      return {
        title: 'Delete Object Store',
        description: <span>This will permanently delete the object store {name} and all its objects.{bucket && ` It holds ${bucket.objects != null ? `${plural(bucket.objects, 'object')}, ` : ''}${formatBytes(bucket.size)}.`} This action cannot be undone.</span>,
        confirmLabel: 'Delete Object Store',
        requireTypedName: action.name,
      }
    case 'seal-bucket':
      return {
        title: 'Seal Object Store',
        description: <span>This will seal the object store {name}, making it read-only. This action cannot be undone.</span>,
        confirmLabel: 'Seal Object Store',
        tone: 'warning',
        requireTypedName: action.name,
      }
    case 'delete-object':
      return {
        title: 'Delete Object',
        description: <span>This will delete the object {name}. This action cannot be undone.</span>,
        confirmLabel: 'Delete Object',
      }
    case 'replace-object':
      return {
        title: 'Replace Object',
        description: (
          <span>
            {action.again === 'conflict' && 'Nothing was uploaded: somebody stored another version in the meantime. '}
            {action.again === 'interrupted' &&
              'The connection to Natscope broke before the answer, so the version in the store may be the one you just uploaded. '}
            The store holds {name} {action.again ? 'now' : 'already'} ({formatBytes(action.current.size)},{' '}
            {formatDateTime(action.current.mod_time)}). Uploading your file ({formatBytes(action.file.size)}) replaces its
            content, and an object store keeps no older versions.{' '}
            {action.description ? 'Its headers stay, and it takes the description you typed.' : 'Its description and headers stay.'}
          </span>
        ),
        confirmLabel: 'Replace Object',
      }
  }
}

function ObjectsTab() {
  const paths = useConnectionPaths()
  const { bucketName } = useParams<{ bucketName: string }>()
  const navigate = useNavigate()
  const { connectionId, currentConnection } = useOutletContext<ConnectionOutletContext>()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [selectedName, setSelectedName] = useState<string | null>(null)
  const [objectSearchQuery, setObjectSearchQuery] = useState('')
  const [uploadDescription, setUploadDescription] = useState('')
  const [confirmAction, setConfirmAction] = useState<ObjectConfirmAction | null>(null)

  const deleteObjectConfirmation = useConfirmation('deleteObject')

  // Fetch buckets to get bucket info
  const { data: buckets = [], refetch: refetchBuckets } = useObjectBuckets(connectionId)
  const selectedBucket = bucketName
    ? buckets.find((b: ObjectBucketInfo) => b.bucket === bucketName) || null
    : null

  // Fetch objects for selected bucket
  const {
    data: objects = [],
    isLoading: objectsLoading,
    error: objectsError,
    isLoadingError,
    refetch: refetchObjects,
  } = useObjects(connectionId, bucketName)

  const selectedObject = objects.find((o) => o.name === selectedName)
  const tooLarge = !!selectedObject && selectedObject.size > PREVIEW_LIMIT_BYTES

  // Fetch selected object data
  const { data: objectData, isLoading: objectLoading } = useObject(
    connectionId,
    bucketName,
    tooLarge ? undefined : selectedObject?.name
  )

  // Mutations
  const { readOnly } = useConnectionPolicy()
  const canDelete = !readOnly && !selectedBucket?.sealed
  const deleteBucket = useDeleteObjectBucket(connectionId)
  const sealBucket = useSealObjectBucket(connectionId)
  const uploadObject = useUploadObject(connectionId, bucketName)
  const deleteObject = useDeleteObject(connectionId, bucketName)

  // Filter objects
  const filteredObjects = (objects ?? []).filter((o: ObjectInfo) =>
    o.name.toLowerCase().includes(objectSearchQuery.toLowerCase())
  )

  // Reset selection when bucket changes
  useEffect(() => {
    setSelectedName(null)
    setObjectSearchQuery('')
  }, [bucketName])

  const previewContent = useMemo(() => {
    if (!objectData) return null
    try {
      const bytes = decodeBase64ToBytes(objectData.data)
      if (bytes.length >= 100000) return null
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      return null
    }
  }, [objectData])

  const askToReplace = (file: File, current: ObjectInfo, again?: 'conflict' | 'interrupted') =>
    setConfirmAction({ type: 'replace-object', name: file.name, file, current, description: uploadDescription, again })

  /** Uploads a new object, or replaces the version the user agreed to lose. */
  const upload = async (file: File, agreed?: ObjectInfo) => {
    try {
      const outcome = await uploadObject.mutateAsync({ file, description: uploadDescription || undefined, replaces: agreed?.nuid })
      const { data: stored } = await refetchObjects()
      if (outcome === 'stored') {
        setUploadDescription('')
        return
      }
      const current = stored?.find((o) => o.name === file.name)
      if (current && current.nuid !== agreed?.nuid) askToReplace(file, current, agreed || outcome === 'interrupted' ? outcome : undefined)
      else if (agreed && !current && outcome === 'conflict') toast.error(`Nothing was uploaded: ${file.name} was deleted in the meantime. Upload it again to store it anew`)
      else toast.error(`Upload of ${file.name} stopped: the connection to Natscope broke`)
    } catch {
      /* toasted by useUploadObject */
    }
  }

  // Handle file upload
  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (fileInputRef.current) fileInputRef.current.value = ''
    if (!file || !bucketName) return
    // Asked first, so that a large file does not travel for nothing. The upload itself refuses an object stored meanwhile.
    const { data: stored, error: listError } = await refetchObjects()
    if (listError) {
      toast.error(`Nothing was uploaded: cannot tell whether the store holds ${file.name} already. ${getErrorMessage(listError)}`)
      return
    }
    const current = stored?.find((o) => o.name === file.name)
    if (current) askToReplace(file, current)
    else await upload(file)
  }

  const performAction = async (action: ObjectConfirmAction) => {
    try {
      if (action.type === 'delete-bucket') {
        await deleteBucket.mutateAsync(action.name)
        navigate(paths.objectBuckets)
        refetchBuckets()
      } else if (action.type === 'seal-bucket') {
        await sealBucket.mutateAsync(action.name)
        refetchBuckets()
      } else if (action.type === 'delete-object') {
        await deleteObject.mutateAsync(action.name)
        if (selectedName === action.name) setSelectedName(null)
        refetchObjects()
      } else if (action.type === 'replace-object') {
        await upload(action.file, action.current)
      }
    } catch {
      /* toasted by the mutation hooks */
    } finally {
      // The upload may have put another question in its place.
      setConfirmAction((asked) => (asked === action ? null : asked))
    }
  }

  const requestAction = (action: ObjectConfirmAction) => {
    if (action.type === 'delete-object' && !deleteObjectConfirmation.enabled) {
      void performAction(action)
      return
    }
    setConfirmAction(action)
  }

  if (!connectionId) return null

  return (
    <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-surface-primary">
      {/* Header */}
      <div className="px-4 py-3 border-b bg-surface-secondary">
        <div className="flex items-center justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="min-w-0 truncate font-semibold text-content-primary" title={bucketName}>{bucketName}</h1>
              {selectedBucket?.sealed && (
                <Badge variant="warning" size="sm">Sealed</Badge>
              )}
            </div>
            <p className="text-sm text-content-tertiary mt-0.5">
              {currentConnection?.name || currentConnection?.urls[0] || 'Unknown connection'}
              {selectedBucket && (
                <span className="ml-2">
                  {selectedBucket.objects != null && `| ${plural(selectedBucket.objects, 'object')} `}| {formatBytes(selectedBucket.size)}
                </span>
              )}
            </p>
          </div>
          {!readOnly && (
            <OverflowMenu
              label="Bucket actions"
              items={[
                ...(selectedBucket && !selectedBucket.sealed
                  ? [{
                      label: 'Seal bucket…',
                      onSelect: () => setConfirmAction({
                        type: 'seal-bucket' as const,
                        name: bucketName!,
                      }),
                    }]
                  : []),
                {
                  label: 'Delete bucket…',
                  destructive: true,
                  onSelect: () => setConfirmAction({
                    type: 'delete-bucket',
                    name: bucketName!,
                  }),
                },
              ]}
            />
          )}
        </div>
      </div>

      {/* Main content */}
      <div className="flex-1 flex min-h-0">
        {/* Objects List */}
        <div className={`w-full border-r bg-surface-primary flex-col md:flex md:w-72 md:shrink-0 ${selectedObject ? 'hidden' : 'flex'}`}>
          <div className="p-3 border-b">
            <div className="flex gap-2 mb-2">
              <Input
                placeholder="Search objects..."
                value={objectSearchQuery}
                onChange={(e) => setObjectSearchQuery(e.target.value)}
                className="flex-1"
              />
              <input
                ref={fileInputRef}
                type="file"
                onChange={handleFileUpload}
                className="hidden"
                disabled={selectedBucket?.sealed || uploadObject.isPending}
              />
              {!readOnly && (
                <Tooltip content={selectedBucket?.sealed ? 'Object store is sealed' : 'Upload file'}>
                  <Button
                    onClick={() => fileInputRef.current?.click()}
                    size="sm"
                    loading={uploadObject.isPending}
                    disabled={selectedBucket?.sealed}
                    aria-label={selectedBucket?.sealed ? 'Object store is sealed' : 'Upload file'}
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                    </svg>
                  </Button>
                </Tooltip>
              )}
            </div>
            <div className="text-xs text-content-tertiary">
              {!isLoadingError && plural(filteredObjects.length, 'object')}
            </div>
          </div>

          <div className="flex-1 overflow-auto">
            {objectsLoading ? (
              <div className="flex items-center justify-center p-4">
                <Spinner size="sm" />
              </div>
            ) : isLoadingError ? (
              <QueryErrorState error={objectsError} onRetry={() => void refetchObjects()} />
            ) : (
              <>
                {filteredObjects.map((obj: ObjectInfo) => (
                  <div
                    key={obj.nuid}
                    className={`pr-2 border-b hover:bg-surface-secondary flex items-start justify-between group ${
                      selectedObject?.name === obj.name ? 'bg-accent-light' : ''
                    }`}
                  >
                    <button
                      type="button"
                      aria-current={selectedObject?.name === obj.name ? 'true' : undefined}
                      className="w-full text-left p-2 flex-1 min-w-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus rounded"
                      onClick={() => setSelectedName(obj.name)}
                    >
                      <span className="block text-sm truncate mb-1" title={obj.name}>{obj.name}</span>
                      <span className="text-xs text-content-tertiary flex gap-2">
                        <span>{formatBytes(obj.size)}</span>
                        <span>{plural(obj.chunks, 'chunk')}</span>
                      </span>
                    </button>
                    {canDelete && (
                      <div className="shrink-0 py-2 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                        <Tooltip content="Delete object">
                          <button
                            onClick={() => requestAction({
                              type: 'delete-object',
                              name: obj.name,
                            })}
                            className="p-1 hover:text-status-error-text"
                            aria-label={`Delete object ${obj.name}`}
                          >
                            <CloseIcon className="w-3.5 h-3.5" />
                          </button>
                        </Tooltip>
                      </div>
                    )}
                  </div>
                ))}

                {filteredObjects.length === 0 && (
                  <div className="p-4 text-center text-sm text-content-tertiary">
                    {objectSearchQuery ? 'No objects match your search' : 'No objects in this store'}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Object Preview */}
        <div className={`flex-1 min-w-0 flex-col overflow-hidden md:flex ${selectedObject ? 'flex' : 'hidden'}`}>
          <BackToList label="All objects" onBack={() => setSelectedName(null)} />
          {selectedObject ? (
            <>
              <div className="p-4 border-b bg-surface-secondary">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0">
                    <h2 className="break-all font-semibold text-content-primary">{selectedObject.name}</h2>
                    <p className="text-sm text-content-tertiary mt-1">
                      {formatBytes(selectedObject.size)} | {plural(selectedObject.chunks, 'chunk')} | Modified: {formatDateTime(selectedObject.mod_time)}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <a
                      href={objectDownloadUrl(connectionId, bucketName ?? '', selectedObject.name)}
                      download={selectedObject.name}
                      className={buttonClassName('secondary', 'sm')}
                    >
                      <svg className="w-4 h-4 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                      </svg>
                      Download
                    </a>
                    {canDelete && (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => requestAction({
                          type: 'delete-object',
                          name: selectedObject.name,
                        })}
                      >
                        Delete
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex-1 overflow-auto p-4">
                {tooLarge ? (
                  <div className="flex items-center justify-center h-full text-sm text-content-tertiary">
                    Too large to preview; download it to view.
                  </div>
                ) : objectLoading ? (
                  <div className="flex items-center justify-center h-full">
                    <Spinner size="lg" />
                  </div>
                ) : previewContent !== null ? (
                  <pre className="w-full h-full p-3 font-mono text-sm border border-border-strong rounded bg-surface-secondary overflow-auto whitespace-pre-wrap">
                    {previewContent}
                  </pre>
                ) : (
                  <div className="flex items-center justify-center h-full text-content-tertiary">
                    <div className="text-center">
                      <svg className="mx-auto h-12 w-12 text-content-muted mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                      </svg>
                      <p className="text-sm">Binary content - download to view</p>
                      <p className="text-xs text-content-muted mt-1">Digest: {selectedObject.digest}</p>
                    </div>
                  </div>
                )}
              </div>

              {selectedObject.description && (
                <div className="p-3 border-t bg-surface-secondary">
                  <p className="text-sm text-content-secondary">{selectedObject.description}</p>
                </div>
              )}
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-content-tertiary">
              <div className="text-center">
                <svg className="mx-auto h-12 w-12 text-content-muted mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                </svg>
                <p className="text-sm mb-4">{readOnly || selectedBucket?.sealed ? 'Select an object to view' : 'Select an object to view or upload a file'}</p>
                {!readOnly && !selectedBucket?.sealed && (
                  <div>
                    <Input
                      placeholder="Description (optional)"
                      value={uploadDescription}
                      onChange={(e) => setUploadDescription(e.target.value)}
                      className="mb-2"
                    />
                    <Button onClick={() => fileInputRef.current?.click()}>
                      <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                      </svg>
                      Upload File
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {confirmAction && (
        <ConnectionConfirm
          isOpen
          {...confirmCopy(confirmAction, selectedBucket)}
          onDontAskAgain={confirmAction.type === 'delete-object' ? deleteObjectConfirmation.disable : undefined}
          onCancel={() => setConfirmAction(null)}
          onConfirm={() => performAction(confirmAction)}
        />
      )}
    </div>
  )
}

export default ObjectsTab
