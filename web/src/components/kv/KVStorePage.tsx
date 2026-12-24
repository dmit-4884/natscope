import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { Link, useParams, useNavigate, useOutletContext } from 'react-router-dom'
import { useConnectionPolicy, useConnectionPaths } from '@/contexts/connection'
import {
  useKVBuckets,
  useKVKeys,
  useKVKey,
  useKVKeyHistory,
  usePutKVKey,
  useDeleteKVKey,
  usePurgeKVKey,
  useDeleteKVBucket,
  usePurgeKVBucket,
  useKVWatch,
  useReadKVKey,
  isKeyChanged,
} from '@/contexts/kv'
import type { KVProtoValue } from '@/api/management'
import { getErrorMessage } from '@/api/errors'
import { formatBytes, formatCount, formatDateTime, formatNsDuration, formatTime } from '@/utils/formatters'
import { decodeBase64ToBytes, decodeBase64ToText, decodeBase64ToUtf8 } from '@/utils/base64'
import { plural } from '@/utils/plural'
import { toast } from '@/utils/toast'
import { useConfirmation } from '@/contexts/settings'
import type { KVBucketInfo, KVChange, KVEntry } from '@/types/management'
import {
  Button,
  Modal,
  Input,
  Badge,
  Alert,
  EmptyState,
  QueryErrorState,
  Spinner,
  SubmitButton,
  SearchInput,
  CloseIcon,
  PlusIcon,
  RefreshIcon,
  OverflowMenu,
  Tabs,
  Toggle,
  tabPanelProps,
  type DestructiveConfirmProps,
} from '@/components/ui'
import ErrorAlert from '@/components/ui/ErrorAlert'
import { ConnectionConfirm } from '@/components/connections/ConnectionConfirm'
import { parseTtl } from '@/utils/duration'
import Tooltip from '../common/Tooltip'
import { BackToList } from '../common/BackToList'
import { MappingLookupNotice } from '../common/MappingLookupNotice'
import { useUnsavedChanges } from '../common/unsavedChanges'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'
import PayloadViewer from '../messages/PayloadViewer'
import { DecodeNotices } from '../messages/DecodeNotices'
import { WireView } from '../messages/WireView'
import { KVProtoBar } from './KVProtoBar'
import { useKVProtoTarget, type KVProtoTarget } from './useKVProtoTarget'
import { keyTtlRaisedTo } from './keyTtl'
import { keyNameError } from './keyName'
import { protoEditBlocker, type EditBlocker } from './protoEdit'

/** Text to edit, or null for a binary value: saving it as text would change its bytes. */
function editableValue(entry: KVEntry, asProto: boolean): string | null {
  if (!asProto) return decodeBase64ToText(entry.value)
  return entry.decoded?.data === undefined ? '{}' : JSON.stringify(entry.decoded.data, null, 2)
}

function storedValue(target: KVProtoTarget | null, text: string): string | KVProtoValue {
  return target
    ? {
        messageType: target.messageType,
        sourceId: target.sourceId,
        framing: target.framing,
        fingerprint: target.pinnedFingerprint,
        json: text,
      }
    : text
}

const NO_KEYS: string[] = []
const PREVIEW_CHARS = 80

function isPrintable(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) return false
  }
  return true
}

function valuePreview(change: Pick<KVChange, 'value' | 'size'>): string {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(decodeBase64ToBytes(change.value))
    if (isPrintable(text)) {
      const line = text.replace(/\s+/g, ' ')
      return line.length > PREVIEW_CHARS || change.size > text.length ? `${line.slice(0, PREVIEW_CHARS)}…` : line
    }
  } catch {
    /* binary values fall through to their size */
  }
  return formatBytes(change.size)
}

function isKeyPattern(text: string): boolean {
  return /[*>]/.test(text)
}

function isValidKeyPattern(text: string): boolean {
  const tokens = text.split('.')
  return tokens.every(
    (token, i) => token !== '' && (!/[*>]/.test(token) || token === '*' || (token === '>' && i === tokens.length - 1)),
  )
}

interface KeyAction {
  type: 'delete-key' | 'purge-key'
  name: string
  /** The value the user agrees to lose. The server refuses the action once the key has another one. */
  entry: KVEntry
  /** Somebody changed the key after the user asked for the action. */
  changed?: boolean
}

type KVConfirmAction = { type: 'delete-bucket' | 'clear-bucket'; name: string } | KeyAction

/** The value an action on a key removes. */
function LostValue({ entry, changed }: Pick<KeyAction, 'entry' | 'changed'>) {
  return (
    <div className="text-sm text-content-secondary" data-testid="kv-lost-value">
      {changed && <p className="mb-1 font-medium text-status-error-text">Nothing was removed: the key was changed since you opened it. It holds a new value now:</p>}
      <p className="text-xs text-content-tertiary">
        Revision {entry.revision}, {formatDateTime(entry.created)}
      </p>
      <p className="mt-1 font-mono text-xs break-all">
        {entry.decoded?.data !== undefined
          ? JSON.stringify(entry.decoded.data).slice(0, PREVIEW_CHARS)
          : valuePreview({ value: entry.value, size: decodeBase64ToBytes(entry.value).length })}
      </p>
    </div>
  )
}

function confirmCopy(
  action: KVConfirmAction,
  bucket: KVBucketInfo | undefined,
): Pick<DestructiveConfirmProps, 'title' | 'description' | 'confirmLabel' | 'requireTypedName' | 'extra'> {
  const { name } = action
  const strong = <strong className="break-all">{name}</strong>
  const held = bucket && (
    <>
      {' '}
      It holds <strong>{plural(bucket.values, 'revision', undefined, formatCount)}</strong> ({formatBytes(bucket.bytes)}).
    </>
  )
  switch (action.type) {
    case 'delete-bucket':
      return {
        title: 'Delete KV Store',
        description: <span>This will permanently delete the KV store {strong} and all its keys.{held} This action cannot be undone.</span>,
        confirmLabel: 'Delete KV Store',
        requireTypedName: name,
      }
    case 'clear-bucket':
      return {
        title: 'Clear KV Store',
        description: (
          <span>
            This removes every key and every revision of the KV store {strong} at once and keeps the bucket. Apps watching
            the bucket are not told: no delete markers are left, so the values they cached stay until they reload.
            {held} This action cannot be undone.
          </span>
        ),
        confirmLabel: 'Clear KV Store',
        requireTypedName: name,
      }
    case 'delete-key':
      return {
        title: 'Delete Key',
        description: <span>This will delete the key {strong}. The deletion will be recorded in the key's history.</span>,
        confirmLabel: 'Delete Key',
        extra: <LostValue {...action} />,
      }
    case 'purge-key':
      return {
        title: 'Purge Key',
        description: <span>This will permanently purge all revisions of the key {strong}. This action cannot be undone.</span>,
        confirmLabel: 'Purge Key',
        extra: <LostValue {...action} />,
      }
  }
}

/** An edited value that is not saved yet, with the revision the edit started from. */
interface KeyDraft {
  value: string
  revision?: number
}

interface NewKey {
  name: string
  value: string
  ttl: string
}

const EMPTY_KEY: NewKey = { name: '', value: '', ttl: '' }

export default function KVStorePage() {
  const paths = useConnectionPaths()
  const { bucketName } = useParams<{ bucketName: string }>()
  const navigate = useNavigate()
  const { connectionId, currentConnection } = useOutletContext<ConnectionOutletContext>()

  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [isCreatingKey, setIsCreatingKey] = useState(false)
  const [keySearchQuery, setKeySearchQuery] = useState('')
  const [newKey, setNewKey] = useState(EMPTY_KEY)
  const latestNewKey = useRef(newKey)
  useLayoutEffect(() => {
    latestNewKey.current = newKey
  })
  const [drafts, setDrafts] = useState<ReadonlyMap<string, KeyDraft>>(new Map())
  const [live, setLive] = useState(false)
  const [listView, setListView] = useState<'keys' | 'changes'>('keys')
  const [showHistory, setShowHistory] = useState(false)
  const [rawChoice, setRawChoice] = useState<{ key: string | null; revision?: number; on: boolean } | null>(null)
  const [confirmAction, setConfirmAction] = useState<KVConfirmAction | null>(null)

  const deleteKeyConfirmation = useConfirmation('deleteKvKey')
  const purgeKeyConfirmation = useConfirmation('purgeKvHistory')

  // Fetch bucket info
  const { data: buckets = [] } = useKVBuckets(connectionId)
  const bucketInfo = buckets.find(b => b.bucket === bucketName)
  const allowsKeyTtl = !!bucketInfo?.limit_marker_ttl
  const mirrorOf = bucketInfo?.mirror_of
  const keyTtl = parseTtl(allowsKeyTtl ? newKey.ttl : '')
  const raisedTtlNs = keyTtlRaisedTo(keyTtl.value, bucketInfo?.limit_marker_ttl, bucketInfo?.history ?? 1)

  const searchText = keySearchQuery.trim()
  const badPattern = isKeyPattern(searchText) && !isValidKeyPattern(searchText)
  const keyPattern = isKeyPattern(searchText) && !badPattern ? searchText : ''
  const { data: keyList, isLoading: keysLoading, error: keysError, refetch: refetchKeys } = useKVKeys(
    connectionId,
    bucketName,
    keyPattern
  )
  const keys = keyList?.keys ?? NO_KEYS
  const lookupKey = keyList?.truncated && searchText && !isKeyPattern(searchText) && searchText.split('.').every(Boolean) ? searchText : ''
  const { data: lookup } = useKVKeys(connectionId, bucketName, lookupKey, lookupKey !== '')
  const exactKey = lookupKey && lookup?.keys.includes(lookupKey) ? lookupKey : ''
  const watch = useKVWatch(connectionId, bucketName, keyPattern, live)

  // Fetch selected key value
  const { data: keyEntry, error: keyError, refetch: refetchKey } = useKVKey(
    connectionId,
    bucketName,
    selectedKey ?? undefined
  )

  // History is fetched only while its modal is open: the server reads the revisions one by one.
  const {
    data: keyHistory,
    isLoading: historyLoading,
    error: historyError,
    refetch: refetchHistory,
  } = useKVKeyHistory(
    connectionId,
    bucketName,
    showHistory && selectedKey ? selectedKey : undefined
  )

  const { target, lookup: mappingLookup, lookupError, retryLookup } = useKVProtoTarget(bucketName ?? '', selectedKey ?? '', keyEntry?.decoded)
  const { target: newKeyTarget } = useKVProtoTarget(bucketName ?? '', newKey.name.trim())
  const editBlocker: EditBlocker | null = selectedKey && keyNameError(selectedKey)
    ? { reason: 'NATS clients refuse a key of this name, and so does natscope when it writes. You can read, delete and purge the key here.' }
    : target && keyEntry
      ? protoEditBlocker(target, keyEntry.decoded)
      : null
  const newNameError = keyNameError(newKey.name.trim())

  const { readOnly } = useConnectionPolicy()

  // Mutations
  const deleteBucket = useDeleteKVBucket(connectionId)
  const purgeBucket = usePurgeKVBucket(connectionId)
  const putKey = usePutKVKey(connectionId, bucketName)
  const deleteKey = useDeleteKVKey(connectionId, bucketName)
  const purgeKey = usePurgeKVKey(connectionId, bucketName)
  const readKey = useReadKVKey(connectionId, bucketName)

  const textMatches = keyPattern ? keys : keys.filter((k) => k.toLowerCase().includes(searchText.toLowerCase()))
  const filteredKeys = exactKey && !textMatches.includes(exactKey) ? [exactKey, ...textMatches] : textMatches
  const partial = !!keyList?.truncated

  const draft = selectedKey === null ? undefined : drafts.get(selectedKey)
  const valueDirty = draft !== undefined
  const loadedValue = keyEntry && !isCreatingKey ? editableValue(keyEntry, !!target) : ''
  const editingValue = valueDirty ? draft.value : (loadedValue ?? '')
  const binaryValue = !valueDirty && loadedValue === null
  const setDraft = (key: string, next: KeyDraft | null) =>
    setDrafts((prev) => {
      const drafts = new Map(prev)
      if (next) drafts.set(key, next)
      else drafts.delete(key)
      return drafts
    })
  const setEditingValue = (value: string) => {
    if (selectedKey === null) return
    const revision = draft?.revision ?? keyEntry?.revision
    setDraft(selectedKey, value === loadedValue && revision === keyEntry?.revision ? null : { value, revision })
  }
  const release = useUnsavedChanges(drafts.size > 0 || newKey.name !== '' || newKey.value !== '')
  const changedWhileEditing =
    valueDirty && draft.revision !== undefined && !!keyEntry && keyEntry.revision > draft.revision

  const undecodable = !!keyEntry?.decoded?.error && keyEntry.decoded.data === undefined
  const showRaw = rawChoice && rawChoice.key === selectedKey && rawChoice.revision === keyEntry?.revision ? rawChoice.on : undecodable

  // Reset selection AND search on bucket change — a stale search filter
  // would hide all keys in the new bucket, looking like it's empty.
  const detailOpen = !!selectedKey || isCreatingKey

  useEffect(() => {
    setSelectedKey(null)
    setIsCreatingKey(false)
    setKeySearchQuery('')
  }, [bucketName])

  useEffect(() => {
    setShowHistory(false)
  }, [selectedKey, bucketName])

  const closeNewKey = () => {
    setIsCreatingKey(false)
    setNewKey(EMPTY_KEY)
  }

  const handleCreateKey = async () => {
    const key = newKey.name.trim()
    if (!key || newNameError || keyTtl.error || mappingLookup !== 'ready') return
    try {
      const { revision } = await putKey.mutateAsync({ key, value: storedValue(newKeyTarget, newKey.value), ttl: keyTtl.value, createOnly: true })
      const typed = latestNewKey.current
      // Another name typed meanwhile starts another key. Another value becomes an edit of the key that exists now.
      if (typed.name.trim() === key) {
        closeNewKey()
        if (typed.value !== newKey.value) {
          setDraft(key, { value: typed.value, revision })
          setSelectedKey(key)
        }
      }
      refetchKeys()
    } catch {
      /* toasted by usePutKVKey */
    }
  }

  const handleSaveKey = async () => {
    if (!selectedKey || mappingLookup !== 'ready' || editBlocker) return
    try {
      const { revision } = await putKey.mutateAsync({
        key: selectedKey,
        value: storedValue(target, editingValue),
        expectedRevision: draft ? draft.revision : keyEntry?.revision,
      })
      // Text typed while the request ran stays, as an edit of the revision just written.
      setDrafts((prev) => {
        const typed = prev.get(selectedKey)
        if (!typed) return prev
        const next = new Map(prev)
        if (typed.value === editingValue) next.delete(selectedKey)
        else next.set(selectedKey, { ...typed, revision })
        return next
      })
      refetchKeys()
    } catch {
      /* toasted by usePutKVKey */
    }
  }

  const performAction = async (action: KVConfirmAction) => {
    try {
      if ('entry' in action) {
        const remove = action.type === 'delete-key' ? deleteKey : purgeKey
        await remove.mutateAsync({ key: action.name, revision: action.entry.revision })
        setDraft(action.name, null)
        if (selectedKey === action.name) setSelectedKey(null)
        refetchKeys()
      } else if (action.type === 'delete-bucket') {
        await deleteBucket.mutateAsync(action.name)
        release()
        navigate(paths.kvBuckets)
      } else {
        await purgeBucket.mutateAsync(action.name)
        setSelectedKey(null)
        setDrafts(new Map())
        refetchKeys()
      }
      setConfirmAction(null)
    } catch (error) {
      if ('entry' in action && isKeyChanged(error)) await askAgain(action)
      else setConfirmAction(null) // toasted by the mutation hooks
    }
  }

  const readForAction = async (name: string) => {
    try {
      return await readKey(name)
    } catch (error) {
      toast.error(`Nothing was removed: cannot read ${name}. ${getErrorMessage(error)}`)
      refetchKeys()
      return null
    }
  }

  const askAgain = async (action: KeyAction) => {
    const entry = await readForAction(action.name)
    setConfirmAction(entry && { ...action, entry, changed: true })
  }

  const confirmationOf = (type: KeyAction['type']) => (type === 'delete-key' ? deleteKeyConfirmation : purgeKeyConfirmation)

  const requestKeyAction = async (type: KeyAction['type'], name: string) => {
    // The value on the screen is the one the user decides on; for a key of the list nobody has seen any.
    const entry = name === selectedKey && keyEntry ? keyEntry : await readForAction(name)
    if (!entry) return
    const action: KeyAction = { type, name, entry }
    if (confirmationOf(type).enabled) setConfirmAction(action)
    else void performAction(action)
  }

  if (!connectionId || !bucketName) {
    return null
  }

  return (
    <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-surface-primary">
      {/* Header */}
      <div className="px-4 py-3 border-b bg-surface-secondary">
        <div className="flex items-center justify-between">
          <div className="min-w-0">
            <h1 className="truncate font-semibold text-content-primary" title={bucketName}>{bucketName}</h1>
            <p className="text-sm text-content-tertiary mt-0.5">
              {currentConnection?.name || currentConnection?.urls[0] || 'Unknown connection'}
              {bucketInfo && (
                <span className="ml-2">
                  | {plural(bucketInfo.values, 'revision')} | {formatBytes(bucketInfo.bytes)}
                </span>
              )}
            </p>
          </div>
          {!readOnly && (
            <OverflowMenu
              label="Bucket actions"
              items={[
                ...(mirrorOf ? [] : [
                  {
                    label: 'Edit bucket…',
                    onSelect: () => navigate(paths.editKVBucket(bucketName)),
                  },
                  {
                    label: 'Clear bucket…',
                    destructive: true,
                    onSelect: () => setConfirmAction({
                      type: 'clear-bucket',
                      name: bucketName,
                    }),
                  },
                ]),
                {
                  label: 'Delete bucket…',
                  destructive: true,
                  onSelect: () => setConfirmAction({
                    type: 'delete-bucket',
                    name: bucketName,
                  }),
                },
              ]}
            />
          )}
        </div>
      </div>

      {mirrorOf ? (
        <EmptyState
          title={`Mirror of ${mirrorOf}`}
          description="NATS serves a mirror's keys under the name of the bucket it mirrors, so they are read and written there."
          action={
            <Link to={paths.kvBucket(mirrorOf)} className="text-accent hover:text-accent-text">
              {mirrorOf}
            </Link>
          }
        />
      ) : (
        <div className="flex-1 flex min-h-0">
          {/* Keys List */}
          <div className={`w-full border-r bg-surface-primary flex-col md:flex md:w-72 md:shrink-0 ${detailOpen ? 'hidden' : 'flex'}`}>
            <div className="p-3 border-b">
              <SearchInput
                placeholder="Search keys, or a pattern like orders.>"
                value={keySearchQuery}
                onChange={setKeySearchQuery}
                debounce={200}
                size="sm"
                className="mb-2"
              />
              <div className="flex items-center justify-between">
                <span className="text-xs text-content-tertiary">
                  {`${plural(filteredKeys.length, 'key', undefined, formatCount)}${partial && (!searchText || keyPattern) ? ' loaded' : ''}`}
                </span>
                {!readOnly && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="New key"
                    onClick={() => {
                      setIsCreatingKey(true)
                      setSelectedKey(null)
                    }}
                  >
                    <PlusIcon className="w-4 h-4" />
                  </Button>
                )}
              </div>
              {badPattern && (
                <p className="mt-1 text-xs text-status-warning-text">
                  Use * or &gt; as a whole part of the key, like <span className="font-mono">orders.*</span> or{' '}
                  <span className="font-mono">orders.&gt;</span>
                </p>
              )}
              {keyList?.truncated && (
                <p className="mt-1 text-xs text-content-tertiary" data-testid="kv-keys-truncated">
                  Only the first {plural(keys.length, 'key')} are loaded. Narrow the search with a pattern like{' '}
                  <span className="font-mono">orders.&gt;</span>
                  {searchText && !keyPattern && <> The text filter only searched the {plural(keys.length, 'loaded key')}.</>}
                </p>
              )}
              <div className="mt-2 flex items-center gap-2 text-xs">
                <Toggle
                  size="xs"
                  checked={live}
                  onChange={(on) => {
                    setLive(on)
                    if (!on) setListView('keys')
                  }}
                  label="Live updates"
                />
                <span className="text-content-secondary">Live updates</span>
                {watch.status === 'starting' && <span className="text-content-tertiary">Starting…</span>}
                {watch.status === 'reconnecting' && (
                  <span className="min-w-0 truncate text-status-warning-text" title={watch.error}>
                    Reconnecting… ({watch.error})
                  </span>
                )}
                {watch.status === 'live' && (
                  <span className="flex items-center gap-1 text-status-success-text">
                    <span className="w-1.5 h-1.5 rounded-full bg-status-success-text" aria-hidden="true" />
                    <span>Live</span>
                  </span>
                )}
                {watch.status === 'offline' && (
                  <span className="min-w-0 truncate text-status-warning-text">
                    The bucket's stream is offline; waiting for its server to return
                  </span>
                )}
              </div>
              {watch.status === 'stopped' && (
                <div className="mt-1 flex items-center gap-2 text-xs text-status-error-text">
                  <span className="min-w-0 truncate" title={watch.error}>Stopped: {watch.error}</span>
                  <Button size="sm" variant="ghost" onClick={watch.restart}>
                    {watch.crowdedOut ? 'Make it live here' : 'Restart'}
                  </Button>
                </div>
              )}
              {live && (
                <Tabs
                  variant="pills"
                  label="Key list view"
                  idPrefix="kv-list"
                  className="mt-2 w-fit"
                  value={listView}
                  onChange={(view) => setListView(view as 'keys' | 'changes')}
                  tabs={[
                    { value: 'keys', label: 'Keys' },
                    { value: 'changes', label: `Changes (${watch.changes.length})` },
                  ]}
                />
              )}
            </div>

            <div className="flex-1 overflow-auto" {...(live ? tabPanelProps('kv-list', listView) : {})}>
              {live && listView === 'changes' ? (
                watch.changes.length === 0 ? (
                  <p className="p-4 text-center text-sm text-content-tertiary">
                    No changes yet. Changes made from now on show up here.
                  </p>
                ) : (
                  <ul>
                    {watch.changes.map((change) => (
                      <li key={`${change.revision}-${change.key}`} className="border-b">
                        <button
                          type="button"
                          className={`w-full text-left p-2 hover:bg-surface-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus ${
                            selectedKey === change.key ? 'bg-accent-light' : ''
                          }`}
                          onClick={() => {
                            setSelectedKey(change.key)
                            setIsCreatingKey(false)
                          }}
                        >
                          <span className="flex items-center gap-2">
                            <span className="font-mono text-sm truncate min-w-0" title={change.key}>{change.key}</span>
                            <Badge size="sm" variant={change.operation === 'put' ? 'success' : change.operation === 'delete' ? 'warning' : 'error'}>
                              {change.operation}
                            </Badge>
                          </span>
                          <span className="block text-2xs text-content-tertiary truncate">
                            rev {change.revision} · {formatTime(change.created)}
                            {change.operation === 'put' && ` · ${valuePreview(change)}`}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )
              ) : keysLoading ? (
                <div className="flex items-center justify-center p-4">
                  <Spinner size="sm" />
                </div>
              ) : keysError && !keyList ? (
                <ErrorAlert className="m-3" message={getErrorMessage(keysError)} onRetry={refetchKeys} />
              ) : (
                <>
                  {filteredKeys.map((key: string) => (
                    <div
                      key={key}
                      className={`pr-2 border-b hover:bg-surface-secondary flex items-center justify-between group ${
                        selectedKey === key ? 'bg-accent-light' : ''
                      }`}
                    >
                      <button
                        type="button"
                        title={key}
                        aria-current={selectedKey === key ? 'true' : undefined}
                        className="w-full text-left p-2 text-sm truncate flex-1 min-w-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus rounded"
                        onClick={() => {
                          setSelectedKey(key)
                          setIsCreatingKey(false)
                        }}
                      >
                        {key}
                        {drafts.has(key) && (
                          <span
                            role="img"
                            aria-label="Unsaved changes"
                            title="Unsaved changes"
                            className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-amber-500 align-middle"
                          />
                        )}
                      </button>
                      {!readOnly && (
                        <div className="flex gap-1 shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                          <Tooltip content="Purge all revisions">
                            <button
                              onClick={() => {
                                void requestKeyAction('purge-key', key)
                              }}
                              className="p-1 hover:text-orange-600"
                              aria-label={`Purge all revisions of ${key}`}
                            >
                              <RefreshIcon className="w-3.5 h-3.5" />
                            </button>
                          </Tooltip>
                          <Tooltip content="Delete key">
                            <button
                              onClick={() => {
                                void requestKeyAction('delete-key', key)
                              }}
                              className="p-1 hover:text-status-error-text"
                              aria-label={`Delete key ${key}`}
                            >
                              <CloseIcon className="w-3.5 h-3.5" />
                            </button>
                          </Tooltip>
                        </div>
                      )}
                    </div>
                  ))}

                  {filteredKeys.length === 0 && (
                    <div className="p-4 text-center text-sm text-content-tertiary">
                      {keySearchQuery ? `No keys match your search${partial && !keyPattern ? ' among the loaded keys' : ''}` : 'No keys in this bucket'}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Key Editor */}
          <div className={`flex-1 min-w-0 flex-col overflow-hidden md:flex ${detailOpen ? 'flex' : 'hidden'}`}>
            <BackToList
              label="All keys"
              onBack={() => {
                setSelectedKey(null)
                setIsCreatingKey(false)
              }}
            />
            {isCreatingKey && !readOnly ? (
              <>
                <div className="p-4 border-b bg-surface-secondary">
                  <h2 className="font-semibold text-content-primary">Create New Key</h2>
                  <p className="text-sm text-content-tertiary mt-1">
                    Add a new key to bucket "{bucketName}"
                  </p>
                </div>

                <div className="flex-1 overflow-auto p-4 space-y-4">
                  {mappingLookup === 'failed' && <MappingLookupNotice error={lookupError} onRetry={() => void retryLookup()} />}
                  <div>
                    <label htmlFor="kv-new-key-name" className="block text-sm font-medium text-gray-700 mb-1">Key Name</label>
                    <Input
                      id="kv-new-key-name"
                      value={newKey.name}
                      onChange={(e) => setNewKey({ ...newKey, name: e.target.value })}
                      placeholder="my.key.name"
                      error={!!newNameError}
                      errorMessage={newNameError ?? undefined}
                    />
                    {newKeyTarget && (
                      <p className="mt-1 text-xs text-content-tertiary" data-testid="kv-new-proto">
                        Stored as Protobuf <span className="font-mono">{newKeyTarget.messageType}</span> (mapping{' '}
                        <span className="font-mono">{newKeyTarget.pattern}</span>)
                      </p>
                    )}
                  </div>

                  {allowsKeyTtl ? (
                    <div>
                      <label htmlFor="kv-new-key-ttl" className="block text-sm font-medium text-gray-700 mb-1">TTL</label>
                      <Input
                        id="kv-new-key-ttl"
                        value={newKey.ttl}
                        onChange={(e) => setNewKey({ ...newKey, ttl: e.target.value })}
                        placeholder="e.g. 30s, 5m or 1h; empty keeps the key"
                        error={!!keyTtl.error}
                        errorMessage={keyTtl.error}
                      />
                      {raisedTtlNs !== undefined && (
                        <p className="mt-1 text-xs text-status-warning-text">
                          This bucket&apos;s marker TTL is {formatNsDuration(raisedTtlNs)}; NATS raises shorter key TTLs to it.
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-content-tertiary">
                      To give keys a TTL, set a key TTL marker in the{' '}
                      <Link to={paths.editKVBucket(bucketName)} className="text-accent hover:text-accent-text">
                        bucket settings
                      </Link>
                      .
                    </p>
                  )}

                  <div className="flex-1 flex flex-col">
                    <label htmlFor="kv-new-key-value" className="block text-sm font-medium text-gray-700 mb-1">Value</label>
                    <textarea
                      id="kv-new-key-value"
                      value={newKey.value}
                      onChange={(e) => setNewKey({ ...newKey, value: e.target.value })}
                      className="flex-1 w-full p-3 font-mono text-sm border border-border-strong rounded resize-none focus:outline-none focus:ring-2 focus:ring-border-focus"
                      placeholder={newKeyTarget ? `JSON for ${newKeyTarget.messageType}` : 'Enter value (text or JSON)'}
                      spellCheck={false}
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 p-3 border-t bg-surface-secondary">
                  <Button variant="secondary" onClick={closeNewKey}>
                    Cancel
                  </Button>
                  <SubmitButton onSubmit={handleCreateKey} disabled={!newKey.name.trim() || !!newNameError || !!keyTtl.error || mappingLookup !== 'ready'}>
                    Create Key
                  </SubmitButton>
                </div>
              </>
            ) : selectedKey ? (
              <>
                <div className="p-4 border-b bg-surface-secondary">
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <div className="min-w-0">
                      <h2 className="break-all font-semibold text-content-primary">{selectedKey}</h2>
                      <p className="text-sm text-content-tertiary mt-1">
                        {keyEntry && (
                          <span className="flex flex-wrap items-center gap-2">
                            <Badge variant="default" size="sm" className="whitespace-nowrap">Rev {keyEntry.revision}</Badge>
                            <span>Last updated: {formatDateTime(keyEntry.created)}</span>
                            {keyEntry.ttl && (
                              <span data-testid="kv-key-expiry">
                                TTL {formatNsDuration(keyEntry.ttl)}, expires {formatDateTime(keyEntry.created + keyEntry.ttl / 1_000_000)}
                              </span>
                            )}
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setShowHistory(true)}
                      >
                        History
                      </Button>
                      {!readOnly && (
                        <>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void requestKeyAction('purge-key', selectedKey)}
                          >
                            Purge
                          </Button>
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => void requestKeyAction('delete-key', selectedKey)}
                          >
                            Delete
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {target && keyEntry && (
                  <KVProtoBar
                    bucket={bucketName}
                    target={target}
                    showRaw={showRaw}
                    onToggleRaw={() => setRawChoice({ key: selectedKey, revision: keyEntry.revision, on: !showRaw })}
                  />
                )}

                <div className="flex-1 overflow-auto p-4 flex flex-col gap-3">
                  {keyEntry?.ttl && !readOnly && (
                    <p className="text-xs text-content-tertiary">
                      A TTL can only be set when a key is created, so saving writes a revision without one and the key
                      will stop expiring.
                    </p>
                  )}
                  {keyEntry && keyError && (
                    <Alert variant="warning">
                      This is the value loaded last. The server gave no newer one: {getErrorMessage(keyError)}
                    </Alert>
                  )}
                  {changedWhileEditing && (
                    <Alert variant="warning">
                      This key changed on the server (revision {keyEntry.revision}) while you were editing. Saving will
                      fail; Reset loads the new value.
                    </Alert>
                  )}
                  {mappingLookup === 'failed' && <MappingLookupNotice error={lookupError} onRetry={() => void retryLookup()} />}
                  {editBlocker && (
                    <Alert variant="warning" data-testid="kv-read-only">
                      {editBlocker.reason}
                      {editBlocker.reload && (
                        <Button size="sm" variant="secondary" className="ml-2" onClick={() => void refetchKey()}>
                          Load again
                        </Button>
                      )}
                    </Alert>
                  )}
                  {target && keyEntry && undecodable && (
                    <Alert variant="warning">
                      The stored value does not decode as {target.messageType}. {keyEntry.decoded?.error}
                      {!showRaw && !editBlocker && ` Saving encodes the JSON below as ${target.messageType}.`}
                    </Alert>
                  )}
                  {target && keyEntry?.decoded && !undecodable && (
                    <DecodeNotices
                      notes={keyEntry.decoded.notes}
                      messageType={target.messageType}
                      totalBytes={decodeBase64ToBytes(keyEntry.value).length}
                      error={keyEntry.decoded.error}
                    />
                  )}
                  {!keyEntry ? (
                    keyError ? (
                      <QueryErrorState error={keyError} title="Failed to load the value" onRetry={() => void refetchKey()} />
                    ) : (
                      <div className="flex items-center justify-center h-full">
                        <Spinner size="lg" />
                      </div>
                    )
                  ) : target && showRaw ? (
                    <WireView dataBase64={keyEntry.value} totalBytes={decodeBase64ToBytes(keyEntry.value).length} />
                  ) : binaryValue ? (
                    <>
                      <p className="text-xs text-content-tertiary" data-testid="kv-binary-value">
                        This value is not UTF-8 text, so it is read-only here: saving it as text would change its bytes.
                      </p>
                      <div className="flex-1 min-h-0">
                        <PayloadViewer rawData={keyEntry.value} defaultMode="hex" />
                      </div>
                    </>
                  ) : (
                    <textarea
                      value={editingValue}
                      onChange={(e) => setEditingValue(e.target.value)}
                      aria-label="Key value"
                      readOnly={readOnly || !!editBlocker}
                      className="w-full flex-1 min-h-0 p-3 font-mono text-sm border border-border-strong rounded resize-none focus:outline-none focus:ring-2 focus:ring-border-focus"
                      spellCheck={false}
                    />
                  )}
                </div>

                {!readOnly && keyEntry && !binaryValue && (
                  <div className="flex justify-end gap-2 p-3 border-t bg-surface-secondary">
                    <Button
                      variant="secondary"
                      onClick={() => setDraft(selectedKey, null)}
                      disabled={!valueDirty}
                    >
                      Reset
                    </Button>
                    {/* Saving the same value still means something for a key with a TTL: it stops expiring. */}
                    <SubmitButton onSubmit={handleSaveKey} disabled={showRaw || !!editBlocker || mappingLookup !== 'ready' || (!valueDirty && !keyEntry.ttl)}>
                      Save Value
                    </SubmitButton>
                  </div>
                )}
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-content-tertiary">
                <div className="text-center">
                  <svg className="mx-auto h-12 w-12 text-content-muted mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
                  </svg>
                  <p className="text-sm mb-4">Select a key to view/edit</p>
                  {!readOnly && (
                    <Button
                      onClick={() => {
                        setIsCreatingKey(true)
                        setSelectedKey(null)
                      }}
                    >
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

      {/* Key History */}
      {showHistory && selectedKey && (
        <Modal
          isOpen={true}
          onClose={() => setShowHistory(false)}
          title={`History: ${selectedKey}`}
        >
          <Modal.Body>
            {historyLoading ? (
              <div className="flex items-center justify-center p-6">
                <Spinner size="md" />
              </div>
            ) : historyError && !keyHistory ? (
              <ErrorAlert message={getErrorMessage(historyError)} onRetry={refetchHistory} />
            ) : !keyHistory || keyHistory.length === 0 ? (
              <p className="text-sm text-content-tertiary text-center py-6">
                No history available for this key
              </p>
            ) : (
              <div className="space-y-3 max-h-96 overflow-auto">
                {[...keyHistory].reverse().map((entry) => (
                  <div key={entry.revision} className="border rounded p-3">
                    <div className="flex items-center gap-2 mb-2">
                      <Badge variant="default" size="sm">Rev {entry.revision}</Badge>
                      <Badge
                        variant={
                          entry.operation === 'put'
                            ? 'success'
                            : entry.operation === 'delete'
                            ? 'warning'
                            : 'error'
                        }
                        size="sm"
                      >
                        {entry.operation}
                      </Badge>
                      <span className="text-xs text-content-tertiary">
                        {formatDateTime(entry.created)}
                      </span>
                    </div>
                    {entry.operation === 'put' ? (
                      <pre className="text-xs font-mono bg-surface-secondary rounded p-2 max-h-32 overflow-auto whitespace-pre-wrap break-all">
                        {entry.decoded?.notes.status === 'complete'
                          ? JSON.stringify(entry.decoded.data, null, 2)
                          : decodeBase64ToUtf8(entry.value)}
                      </pre>
                    ) : (
                      <p className="text-xs text-content-muted italic">
                        {entry.operation === 'delete' ? 'Delete marker' : 'Purge marker'}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Modal.Body>
          <Modal.Footer>
            <Button variant="secondary" onClick={() => setShowHistory(false)}>
              Close
            </Button>
          </Modal.Footer>
        </Modal>
      )}

      {confirmAction && (
        <ConnectionConfirm
          isOpen
          {...confirmCopy(confirmAction, bucketInfo)}
          onDontAskAgain={'entry' in confirmAction ? confirmationOf(confirmAction.type).disable : undefined}
          onCancel={() => setConfirmAction(null)}
          onConfirm={() => performAction(confirmAction)}
        />
      )}
    </div>
  )
}
