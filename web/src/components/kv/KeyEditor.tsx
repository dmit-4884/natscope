import { useEffect, useMemo, useState } from 'react'
import { NS_PER_MS } from '@/utils/duration'
import { getErrorMessage, isKeyNotFound } from '@/api/errors'
import { Alert, Badge, Button, QueryErrorState, Spinner, SubmitButton } from '@/components/ui'
import { useKVKey, useSaveKVKey } from '@/contexts/kv'
import type { KVEntry } from '@/types/management'
import { decodeBase64ToBytes } from '@/utils/base64'
import { formatDateTime, formatNsDuration } from '@/utils/formatters'
import { describeLineBreaks, editText, shownText } from '@/utils/lineBreaks'
import { MappingLookupNotice } from '../common/MappingLookupNotice'
import { DecodeNotices } from '../messages/DecodeNotices'
import PayloadViewer from '../messages/PayloadViewer'
import { WireView } from '../messages/WireView'
import { GoneKey } from './GoneKey'
import { editableValue, storedValue, type KeyDraft } from './keyDraft'
import { KeyHeader } from './KeyHeader'
import { KeyHistoryModal } from './KeyHistory'
import { keyNameError } from './keyName'
import { KVProtoBar } from './KVProtoBar'
import { protoEditBlocker, type EditBlocker } from './protoEdit'
import type { Removal } from './useKeyRemoval'
import { useKVProtoTarget } from './useKVProtoTarget'

const FOREIGN_NAME: EditBlocker = {
  reason: 'NATS clients refuse a key of this name, and so does natscope when it writes. You can read, delete and purge the key here.',
}

interface KeyEditorProps {
  connectionId: string
  bucket: string
  name: string
  /** How long the bucket keeps any key, in nanoseconds. */
  bucketTtl: number | undefined
  draft: KeyDraft | undefined
  onDraft: (next: (draft: KeyDraft | undefined) => KeyDraft | undefined) => void
  readOnly: boolean
  onRemove: (removal: Removal, shown: KVEntry | undefined) => void
}

/** The value of one key. Mount it anew for another key. */
export function KeyEditor({ connectionId, bucket, name, bucketTtl, draft, onDraft, readOnly, onRemove }: KeyEditorProps) {
  const { data, error, refetch } = useKVKey(connectionId, bucket, name, bucketTtl)
  const isGone = isKeyNotFound(error)
  const entry = isGone ? undefined : data
  const { target, lookup, lookupError, retryLookup } = useKVProtoTarget(bucket, name, data?.decoded)
  const save = useSaveKVKey(connectionId, bucket)
  const [showsHistory, setShowsHistory] = useState(false)
  const [rawChoice, setRawChoice] = useState<{ revision?: number; on: boolean } | null>(null)

  const loaded = useMemo(() => (entry ? editableValue(entry, !!target) : ''), [entry, target])
  const text = draft?.value ?? loaded
  const shown = useMemo(() => (text === null ? '' : shownText(text)), [text])
  const isSaved = !!entry && !!draft && draft.value === loaded
  useEffect(() => {
    // The server has the text by now, such as after a save whose answer was lost.
    if (isSaved) onDraft(() => undefined)
  }, [isSaved, onDraft])

  if (isGone && !draft) return <GoneKey connectionId={connectionId} bucket={bucket} name={name} readOnly={readOnly} />

  const isDirty = !!draft && !isSaved
  const changedMeanwhile = isDirty && !save.isPending && !!entry && draft.revision !== undefined && entry.revision > draft.revision
  const undecodable = !!entry?.decoded?.error && entry.decoded.data === undefined
  const showRaw = rawChoice && rawChoice.revision === entry?.revision ? rawChoice.on : undecodable
  const blocker = keyNameError(name) ? FOREIGN_NAME : target && entry ? protoEditBlocker(target, entry.decoded) : null
  const lineBreaks = text === null || target ? null : describeLineBreaks(text)

  const edit = (next: string) => {
    if (text === null) return
    const revision = draft?.revision ?? entry?.revision
    const isAsLoaded = !!entry && revision === entry.revision && next === shownText(loaded ?? '')
    onDraft(() => (isAsLoaded ? undefined : { value: editText(text, next), revision }))
  }

  const saveValue = async () => {
    if (text === null || lookup !== 'ready' || blocker) return
    try {
      const { revision } = await save.mutateAsync({
        key: name,
        value: storedValue(target, text),
        ...(isGone ? { createOnly: true } : { expectedRevision: draft ? draft.revision : entry?.revision }),
      })
      // Text typed while the request ran stays, as an edit of the revision just written.
      onDraft((typed) => (!typed || typed.value === text ? undefined : { ...typed, revision }))
    } catch {
      /* toasted by useSaveKVKey */
    }
  }

  const value = () => {
    if (!entry && !isGone) {
      return error ? (
        <QueryErrorState error={error} title="Failed to load the value" onRetry={() => void refetch()} />
      ) : (
        <div className="flex items-center justify-center h-full">
          <Spinner size="lg" />
        </div>
      )
    }
    if (entry && target && showRaw) return <WireView dataBase64={entry.value} totalBytes={decodeBase64ToBytes(entry.value).length} />
    if (entry && text === null) {
      return (
        <>
          <p className="text-xs text-content-tertiary" data-testid="kv-binary-value">
            This value is not UTF-8 text, so it is read-only here: saving it as text would change its bytes.
          </p>
          <div className="flex-1 min-h-0">
            <PayloadViewer rawData={entry.value} defaultMode="hex" />
          </div>
        </>
      )
    }
    return (
      <textarea
        value={shown}
        onChange={(e) => edit(e.target.value)}
        aria-label="Key value"
        readOnly={readOnly || !!blocker}
        className="w-full flex-1 min-h-0 p-3 font-mono text-sm border border-border-field rounded resize-none focus:outline-none focus:ring-2 focus:ring-border-focus"
        spellCheck={false}
      />
    )
  }

  return (
    <>
      <KeyHeader
        name={name}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => setShowsHistory(true)}>
              History
            </Button>
            {!readOnly && !isGone && (
              <>
                <Button variant="secondary" size="sm" onClick={() => onRemove('purge', entry)}>
                  Purge
                </Button>
                <Button variant="danger" size="sm" onClick={() => onRemove('delete', entry)}>
                  Delete
                </Button>
              </>
            )}
          </>
        }
      >
        {entry && (
          <span className="flex flex-wrap items-center gap-2">
            <Badge variant="default" size="sm" className="whitespace-nowrap">Rev {entry.revision}</Badge>
            <span>Last updated: {formatDateTime(entry.created)}</span>
            {entry.ttl && (
              <span data-testid="kv-key-expiry">
                TTL {formatNsDuration(entry.ttl)}, expires {formatDateTime(entry.created + entry.ttl / NS_PER_MS)}
              </span>
            )}
          </span>
        )}
      </KeyHeader>

      {target && entry && (
        <KVProtoBar bucket={bucket} target={target} showRaw={showRaw} onToggleRaw={() => setRawChoice({ revision: entry.revision, on: !showRaw })} />
      )}

      <div className="flex-1 overflow-auto p-4 flex flex-col gap-3">
        {entry?.ttl && !readOnly && (
          <p className="text-xs text-content-tertiary">
            A TTL can only be set when a key is created, so saving writes a revision without one and the key will stop expiring.
          </p>
        )}
        {isGone && (
          <Alert variant="warning">
            This key is no longer in the bucket: it was deleted or it expired while you were editing. Your text is still here, and
            saving it creates the key again.
          </Alert>
        )}
        {entry && error && (
          <Alert variant="warning">
            This is the value loaded last. The server gave no newer one: {getErrorMessage(error)}
          </Alert>
        )}
        {changedMeanwhile && (
          <Alert variant="warning">
            This key changed on the server (revision {entry.revision}) while you were editing. Saving will fail; Reset loads the
            new value.
          </Alert>
        )}
        {lookup === 'failed' && <MappingLookupNotice error={lookupError} onRetry={() => void retryLookup()} />}
        {blocker && (
          <Alert variant="warning" data-testid="kv-read-only">
            {blocker.reason}
            {blocker.reload && (
              <Button size="sm" variant="secondary" className="ml-2" onClick={() => void refetch()}>
                Load again
              </Button>
            )}
          </Alert>
        )}
        {target && entry && undecodable && (
          <Alert variant="warning">
            The stored value does not decode as {target.messageType}. {entry.decoded?.error}
            {!showRaw && !blocker && ` Saving encodes the JSON below as ${target.messageType}.`}
          </Alert>
        )}
        {target && entry?.decoded && !undecodable && (
          <DecodeNotices
            notes={entry.decoded.notes}
            messageType={target.messageType}
            totalBytes={decodeBase64ToBytes(entry.value).length}
            error={entry.decoded.error}
          />
        )}
        {lineBreaks && (
          <p className="text-xs text-content-tertiary" data-testid="kv-line-breaks">
            {lineBreaks}
          </p>
        )}
        {value()}
      </div>

      {!readOnly && (entry || isGone) && text !== null && (
        <div className="flex justify-end gap-2 p-3 border-t bg-surface-secondary">
          <Button variant="secondary" onClick={() => onDraft(() => undefined)} disabled={!isDirty}>
            {isGone ? 'Discard' : 'Reset'}
          </Button>
          {/* Saving the same value still means something for a key with a TTL: it stops expiring. */}
          <SubmitButton onSubmit={saveValue} disabled={showRaw || !!blocker || lookup !== 'ready' || (!isDirty && !entry?.ttl)}>
            {isGone ? 'Create Key' : 'Save Value'}
          </SubmitButton>
        </div>
      )}

      {showsHistory && <KeyHistoryModal connectionId={connectionId} bucket={bucket} name={name} onClose={() => setShowsHistory(false)} />}
    </>
  )
}
