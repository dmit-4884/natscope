import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { isBucketNotFound } from '@/api/errors'
import { Button, EmptyState, PlusIcon, SkeletonRows } from '@/components/ui'
import { useConnectionPaths, useConnectionPolicy } from '@/contexts/connection'
import { useKVBucket } from '@/contexts/kv'
import { useAddressState } from '@/hooks/useAddressState'
import { BackToList } from '../common/BackToList'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'
import { bucketNameError } from '../common/forms/bucketFields'
import { ResourceNotFound } from '../common/ResourceNotFound'
import { useUnsavedChanges } from '../common/unsavedChanges'
import { BucketHeader } from './BucketHeader'
import { EMPTY_KEY, type KeyDraft, type NewKey } from './keyDraft'
import { KeyEditor } from './KeyEditor'
import { KeyList } from './KeyList'
import { NewKeyForm } from './NewKeyForm'
import { useKeyRemoval } from './useKeyRemoval'

type Drafts = ReadonlyMap<string, KeyDraft>
const NO_DRAFTS: Drafts = new Map()

export default function KVStorePage() {
  const paths = useConnectionPaths()
  const navigate = useNavigate()
  const { bucketName = '' } = useParams<{ bucketName: string }>()
  const { connectionId, currentConnection } = useOutletContext<ConnectionOutletContext>()
  const { readOnly } = useConnectionPolicy()
  const [{ key: selected, q: search, deleted }, setAddress] = useAddressState('key', 'q', 'deleted')
  const hasBadName = bucketNameError(bucketName) !== null
  const { data: info, error, isLoading } = useKVBucket(connectionId, hasBadName ? undefined : bucketName)

  const [isCreating, setIsCreating] = useState(false)
  const [newKey, setNewKey] = useState(EMPTY_KEY)
  const latestNewKey = useRef(newKey)
  useLayoutEffect(() => {
    latestNewKey.current = newKey
  })
  const [drafts, setDrafts] = useState(NO_DRAFTS)
  const setDraft = useCallback((name: string, next: (draft: KeyDraft | undefined) => KeyDraft | undefined) => {
    setDrafts((prev) => {
      const draft = next(prev.get(name))
      if (draft === prev.get(name)) return prev
      const drafts = new Map(prev)
      if (draft) drafts.set(name, draft)
      else drafts.delete(name)
      return drafts
    })
  }, [])
  const setSelectedDraft = useCallback((next: Parameters<typeof setDraft>[1]) => setDraft(selected, next), [setDraft, selected])
  const release = useUnsavedChanges(drafts.size > 0 || newKey.name !== '' || newKey.value !== '')

  const onSearch = useCallback((q: string) => setAddress({ q }), [setAddress])
  const select = (key: string) => {
    setAddress({ key })
    setIsCreating(false)
  }
  const startCreating = () => {
    setAddress({ key: '' })
    setIsCreating(true)
  }
  const closeNewKey = () => {
    setIsCreating(false)
    setNewKey(EMPTY_KEY)
  }
  const onCreated = (created: NewKey, revision: number) => {
    const typed = latestNewKey.current
    // Another name typed meanwhile starts another key. Another value becomes an edit of the key that exists now.
    if (typed.name.trim() !== created.name) return
    closeNewKey()
    if (typed.value === created.value) return
    setDraft(created.name, () => ({ value: typed.value, revision }))
    select(created.name)
  }

  const removal = useKeyRemoval({
    connectionId,
    bucket: bucketName,
    history: info?.history,
    onRemoved: (name, removal) => {
      setDraft(name, () => undefined)
      // A deleted key stays open: it shows its history, from which its value can come back.
      if (removal === 'purge' && name === selected) setAddress({ key: '' })
    },
  })

  if (hasBadName || isBucketNotFound(error)) {
    return <ResourceNotFound noun="KV bucket" name={bucketName} deleted={!!info} back={{ to: paths.kvBuckets, label: 'Back to KV buckets' }} />
  }
  if (isLoading) return <SkeletonRows count={6} rowClassName="h-10" className="flex-1 p-6" />

  const isDetailOpen = !!selected || isCreating
  const canCreate = isCreating && !readOnly
  return (
    <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-surface-primary">
      <BucketHeader
        connectionId={connectionId}
        connectionName={currentConnection?.name || currentConnection?.urls[0] || 'Unknown connection'}
        bucket={bucketName}
        info={info}
        readOnly={readOnly}
        onCleared={() => {
          setAddress({ key: '' })
          setDrafts(NO_DRAFTS)
        }}
        onDeleted={() => {
          release()
          navigate(paths.kvBuckets)
        }}
      />

      {info?.mirror_of ? (
        <EmptyState
          title={`Mirror of ${info.mirror_of}`}
          description="NATS serves a mirror's keys under the name of the bucket it mirrors, so they are read and written there."
          action={
            <Link to={paths.kvBucket(info.mirror_of)} className="text-accent hover:text-accent-text">
              {info.mirror_of}
            </Link>
          }
        />
      ) : (
        <div className="flex-1 flex min-h-0">
          <div className={`w-full border-r bg-surface-primary flex-col md:flex md:w-72 md:shrink-0 ${isDetailOpen ? 'hidden' : 'flex'}`}>
            <KeyList
              connectionId={connectionId}
              bucket={bucketName}
              search={search}
              onSearch={onSearch}
              showsDeleted={deleted !== ''}
              onShowDeleted={(shows) => setAddress({ deleted: shows ? '1' : '' })}
              selected={selected}
              onSelect={select}
              edited={drafts}
              readOnly={readOnly}
              onNew={startCreating}
              onRemove={(type, name) => void removal.request(type, name)}
            />
          </div>

          <div className={`flex-1 min-w-0 flex-col overflow-hidden md:flex ${isDetailOpen ? 'flex' : 'hidden'}`}>
            <BackToList label="All keys" onBack={() => select('')} />
            {canCreate ? (
              <NewKeyForm
                connectionId={connectionId}
                bucket={bucketName}
                info={info}
                value={newKey}
                onChange={setNewKey}
                onCancel={closeNewKey}
                onCreated={onCreated}
              />
            ) : selected ? (
              <KeyEditor
                key={selected}
                connectionId={connectionId}
                bucket={bucketName}
                name={selected}
                bucketTtl={info?.ttl}
                draft={drafts.get(selected)}
                onDraft={setSelectedDraft}
                readOnly={readOnly}
                onRemove={(type, shown) => void removal.request(type, selected, shown)}
              />
            ) : (
              <div className="flex-1 flex items-center justify-center text-content-tertiary">
                <div className="text-center">
                  <svg className="mx-auto h-12 w-12 text-content-muted mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
                  </svg>
                  <p className="text-sm mb-4">Select a key to view/edit</p>
                  {!readOnly && (
                    <Button onClick={startCreating}>
                      <PlusIcon className="w-4 h-4 mr-2" />
                      Create New Key
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {removal.dialog}
    </div>
  )
}
