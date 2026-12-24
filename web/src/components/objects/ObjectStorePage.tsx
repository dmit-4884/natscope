import { useCallback, useRef, useState, type ChangeEvent } from 'react'
import { useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { isBucketNotFound } from '@/api/errors'
import { ConnectionConfirm } from '@/components/connections/ConnectionConfirm'
import { Button, EmptyState, Input, SkeletonRows, UploadIcon } from '@/components/ui'
import { useConnectionPaths, useConnectionPolicy } from '@/contexts/connection'
import { useDeleteObject, useObjectBucket, useObjects, useObjectUpload } from '@/contexts/objects'
import { useConfirmation } from '@/contexts/settings'
import { useAddressState } from '@/hooks/useAddressState'
import { BackToList } from '../common/BackToList'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'
import { bucketNameError } from '../common/forms/bucketFields'
import { ResourceNotFound } from '../common/ResourceNotFound'
import { ObjectBucketHeader } from './ObjectBucketHeader'
import { ObjectFiles } from './ObjectFiles'
import { ObjectView } from './ObjectView'
import { ReplaceQuestion } from './ReplaceQuestion'
import { UploadStatus } from './UploadStatus'

export default function ObjectStorePage() {
  const paths = useConnectionPaths()
  const navigate = useNavigate()
  const { bucketName = '' } = useParams<{ bucketName: string }>()
  const { connectionId, currentConnection } = useOutletContext<ConnectionOutletContext>()
  const { readOnly } = useConnectionPolicy()
  const [{ object: selected, q: search }, setAddress] = useAddressState('object', 'q')
  const hasBadName = bucketNameError(bucketName) !== null
  const { data: info, error, isLoading } = useObjectBucket(connectionId, hasBadName ? undefined : bucketName)
  const { data: objects, error: objectsError, refetch } = useObjects(connectionId, hasBadName ? undefined : bucketName)

  const fileInput = useRef<HTMLInputElement>(null)
  const [description, setDescription] = useState('')
  const { upload, start, replace, cancel } = useObjectUpload()
  const isUploadHere = upload?.connectionId === connectionId && upload.bucket === bucketName

  const [deleting, setDeleting] = useState<string | null>(null)
  const deleteObject = useDeleteObject(connectionId, bucketName)
  const deleteConfirmation = useConfirmation('deleteObject')

  const onSearch = useCallback((q: string) => setAddress({ q }), [setAddress])

  if (hasBadName || isBucketNotFound(error)) {
    return <ResourceNotFound noun="object store" name={bucketName} deleted={!!info} back={{ to: paths.objectBuckets, label: 'Back to object stores' }} />
  }
  if (isLoading) return <SkeletonRows count={6} rowClassName="h-10" className="flex-1 p-6" />

  const canWrite = !readOnly && !info?.sealed
  const uploadBlocked = upload ? `Wait until ${upload.file.name} is uploaded` : undefined
  const pickFile = () => fileInput.current?.click()
  const onPicked = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file && (await start({ connectionId, bucket: bucketName, file, description: description || undefined }))) setDescription('')
  }

  const remove = async (name: string) => {
    try {
      await deleteObject.mutateAsync(name)
      if (selected === name) setAddress({ object: '' })
    } catch {
      /* toasted by useDeleteObject */
    }
    setDeleting(null)
  }
  const requestDelete = (name: string) => {
    if (deleteConfirmation.enabled) setDeleting(name)
    else void remove(name)
  }

  const open = selected ? objects?.find((object) => object.name === selected) : undefined
  const details = () => {
    if (open) {
      return (
        <ObjectView
          key={open.name}
          connectionId={connectionId}
          bucket={bucketName}
          object={open}
          onDelete={canWrite ? () => requestDelete(open.name) : undefined}
        />
      )
    }
    if (selected && objects) {
      return <EmptyState title={`There is no object "${selected}"`} description="It was deleted, or the link is wrong." />
    }
    return (
      <div className="flex-1 flex items-center justify-center text-content-tertiary">
        <div className="text-center">
          <p className="text-sm mb-4">{canWrite ? 'Select an object to view or upload a file' : 'Select an object to view'}</p>
          {canWrite && (
            <div>
              <Input
                placeholder="Description (optional)"
                aria-label="Description (optional)"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mb-2"
              />
              <Button onClick={pickFile} disabled={!!upload}>
                <UploadIcon className="w-4 h-4 mr-2" />
                {isUploadHere && upload?.phase === 'running' ? 'Uploading…' : 'Upload File'}
              </Button>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-surface-primary">
      <ObjectBucketHeader
        connectionId={connectionId}
        connectionName={currentConnection?.name || currentConnection?.urls[0] || 'Unknown connection'}
        bucket={bucketName}
        info={info}
        readOnly={readOnly}
        onDeleted={() => navigate(paths.objectBuckets)}
      />
      <input ref={fileInput} type="file" onChange={(event) => void onPicked(event)} className="hidden" disabled={!canWrite || !!upload} />

      <div className="flex-1 flex min-h-0">
        <div className={`w-full border-r bg-surface-primary flex-col md:flex md:w-72 md:shrink-0 ${selected ? 'hidden' : 'flex'}`}>
          {upload && <UploadStatus upload={upload} isHere={isUploadHere} onCancel={cancel} />}
          <ObjectFiles
            objects={objects}
            error={objectsError}
            onRetry={() => void refetch()}
            search={search}
            onSearch={onSearch}
            selected={selected}
            onSelect={(object) => setAddress({ object })}
            onUpload={canWrite ? pickFile : undefined}
            uploadBlocked={uploadBlocked}
            onDelete={canWrite ? requestDelete : undefined}
          />
        </div>
        <div className={`flex-1 min-w-0 flex-col overflow-hidden md:flex ${selected ? 'flex' : 'hidden'}`}>
          <BackToList label="All objects" onBack={() => setAddress({ object: '' })} />
          {details()}
        </div>
      </div>

      {isUploadHere && upload?.phase === 'question' && (
        <ReplaceQuestion key={upload.current.nuid} upload={upload} onCancel={cancel} onReplace={() => void replace().then((isStored) => isStored && setDescription(''))} />
      )}
      {deleting !== null && (
        <ConnectionConfirm
          isOpen
          title="Delete Object"
          description={<span>This will delete the object <strong className="break-all">{deleting}</strong>. This action cannot be undone.</span>}
          confirmLabel="Delete Object"
          onDontAskAgain={deleteConfirmation.disable}
          onCancel={() => setDeleting(null)}
          onConfirm={() => remove(deleting)}
        />
      )}
    </div>
  )
}
