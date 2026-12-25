/**
 * Connect-JSON helpers for setup, checks and cleanup, straight to the backend: POST {base}/{service}/{Method} with a JSON
 * body. They run in the Node process of Playwright.
 *
 *   - int64 and uint64 fields are JSON strings ("10000"), durations are strings like "3600s", bytes are base64.
 *   - enums are the name of the value; retention, storage, discard and the policies of a consumer are plain numbers.
 */

/** The natscope under test; globalSetup.ts starts one unless the environment names it. */
function backend(): string {
  const url = process.env.NATSCOPE_BACKEND_URL
  if (!url) throw new Error('NATSCOPE_BACKEND_URL is not set, although globalSetup.ts starts a server')
  return url
}

export const SVC = {
  connections: 'natscope.nats.connections.v1.ConnectionsService',
  streams: 'natscope.nats.streams.v1.StreamsService',
  management: 'natscope.nats.management.v1.ManagementService',
  messages: 'natscope.nats.messages.v1.MessagesService',
  publish: 'natscope.nats.publish.v1.PublishService',
  history: 'natscope.history.v1.HistoryService',
  templates: 'natscope.templates.v1.TemplatesService',
  mappings: 'natscope.mappings.v1.MappingsService',
  settings: 'natscope.settings.settings.v1.SettingsService',
  sources: 'natscope.proto.sources.v1.SourcesService',
  registry: 'natscope.proto.registry.v1.RegistryService',
  codec: 'natscope.proto.codec.v1.CodecService',
  workspace: 'natscope.workspace.v1.WorkspaceService',
  bookmarks: 'natscope.bookmarks.v1.BookmarksService',
} as const

export async function call<T>(service: string, method: string, body: unknown): Promise<T> {
  const res = await fetch(`${backend()}/${service}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    let code = String(res.status)
    let message = res.statusText || 'request failed'
    try {
      const json = (await res.json()) as { code?: string; message?: string }
      code = json.code ?? code
      message = json.message ?? message
    } catch {
      // body was not JSON (e.g. HTML error page from a proxy) — use the
      // raw text so the error message is still informative.
      try {
        const text = await res.text()
        if (text) message = text.slice(0, 200)
      } catch {
        // ignore secondary read failures
      }
    }
    throw new ConnectError(code, message)
  }
  return (await res.json()) as T
}

export class ConnectError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(`[${code}] ${message}`)
  }
}

/** Waits for a deletion and takes a missing object for a deleted one. */
async function gone(deletion: Promise<unknown>): Promise<void> {
  try {
    await deletion
  } catch (e) {
    if (!(e instanceof ConnectError && /not.?found|does not exist|no.*bucket/i.test(e.message))) throw e
  }
}

export interface SavedConnection {
  id: string
  name: string
  urls: string[]
  auth?: { username?: string; hasPassword?: boolean; [k: string]: unknown }
  meta?: Record<string, unknown>
}

/** Resolve the saved NATS connection by name. */
export async function findConnectionByName(name: string): Promise<SavedConnection> {
  const res = await call<{ connections?: SavedConnection[] }>(
    SVC.connections,
    'ListConnections',
    { pageSize: 500 },
  )
  const conn = (res.connections ?? []).find((c) => c.name === name)
  if (!conn) {
    throw new Error(
      `Saved connection "${name}" not found in the natscope under test`,
    )
  }
  return conn
}

/**
 * Create the e2e stream if it doesn't exist yet. If it exists with a
 * different subject set (older fixture version), recreate it — UpdateStream
 * isn't used on purpose: omitted fields would reset limits like maxMsgSize.
 */
export async function ensureStream(
  connectionId: string,
  name: string,
  subjects: string[],
  maxMsgSize: number,
): Promise<void> {
  const create = () =>
    call(SVC.management, 'CreateStream', {
      connectionId,
      name,
      subjects,
      maxMsgSize,
      maxMsgs: '10000',
    })
  try {
    await create()
    return
  } catch (e) {
    if (!(e instanceof ConnectError && /exist|in use|already/i.test(e.message))) throw e
  }
  const res = await call<{
    stream?: { config?: { subjects?: string[]; maxMsgSize?: number; maxMsgs?: string } }
  }>(
    SVC.streams,
    'GetStream',
    { connectionId, streamName: name },
  )
  const cfg = res.stream?.config ?? {}
  const current = cfg.subjects ?? []
  const subjectsMissing = subjects.some((s) => !current.includes(s))
  const maxMsgSizeMismatch = cfg.maxMsgSize !== undefined && cfg.maxMsgSize !== maxMsgSize
  const maxMsgsMismatch =
    cfg.maxMsgs !== undefined && Number(cfg.maxMsgs) !== 10000
  if (subjectsMissing || maxMsgSizeMismatch || maxMsgsMismatch) {
    await call(SVC.management, 'DeleteStream', {
      connectionId,
      streamName: name,
    })
    await create()
  }
}

/**
 * Ensure a compiled local proto source + subject mapping exist, so the
 * publish tab resolves the given pattern to a proto message type.
 * Returns the source id.
 */
export async function ensureProtoMapping(
  sourceName: string,
  protoDir: string,
  pattern: string,
  messageType: string,
): Promise<string> {
  let sourceId: string | undefined
  const list = await call<{ sources?: Array<{ id: string; name: string }> }>(
    SVC.sources,
    'ListSources',
    { pageSize: 500 },
  )
  sourceId = (list.sources ?? []).find((s) => s.name === sourceName)?.id
  if (!sourceId) {
    const created = await call<{ source?: { id: string } }>(
      SVC.sources,
      'CreateSource',
      { name: sourceName, sourceType: 'SOURCE_TYPE_LOCAL', localPath: protoDir, watcherEnabled: false },
    )
    sourceId = created.source?.id
    if (!sourceId) throw new Error('CreateSource returned no source id')
  }
  // Recompile every run: cheap, and revalidates after backend restarts.
  await call(SVC.sources, 'RefreshSource', { sourceId })

  const mappings = await call<{ mappings?: Array<{ id: string; pattern: string; sourceId?: string }> }>(
    SVC.mappings,
    'ListMappings',
    { pageSize: 500 },
  )
  const existing = (mappings.mappings ?? []).find((m) => m.pattern === pattern)
  if (existing && existing.sourceId !== sourceId) {
    await call(SVC.mappings, 'DeleteMapping', { id: existing.id })
  }
  if (!existing || existing.sourceId !== sourceId) {
    await call(SVC.mappings, 'CreateMapping', {
      pattern,
      messageType,
      sourceId,
    })
  }
  return sourceId
}

/** Publish a message via the backend (used to seed "prefill from last" data). */
export async function publishMessage(
  connectionId: string,
  subject: string,
  subjectPattern: string,
  data: unknown,
): Promise<void> {
  // The proto carries the payload as a JSON string, not a Struct.
  const res = await call<{ error?: string }>(SVC.publish, 'PublishMessage', {
    connectionId,
    subject,
    subjectPattern,
    data: JSON.stringify(data),
  })
  if (res.error) throw new Error(res.error)
}

interface TemplateItem {
  id: string
  name: string
}

interface BehaviorSettings {
  confirmDeleteConsumer?: boolean
  confirmDeleteMessage?: boolean
  confirmDeleteKvKey?: boolean
  confirmDeleteObject?: boolean
  confirmPurgeKvHistory?: boolean
  secureDeleteDefault?: boolean
}

/** Reset all user settings to defaults (test isolation for behavior toggles). */
export async function resetSettings(): Promise<void> {
  await call(SVC.settings, 'ResetSettings', {})
}

/** Restore settings from a previous snapshot (see snapshotSettings). */
export async function restoreSettings(snap: {
  settings?: { behavior?: BehaviorSettings; messages?: Record<string, unknown> }
}): Promise<void> {
  const s = snap.settings ?? {}
  // Use UpdateSettings with all captured sections so the user's real config
  // is put back exactly as it was before the test suite ran.
  await call(SVC.settings, 'UpdateSettings', {
    behavior: s.behavior ?? {},
    ...(s.messages !== undefined ? { messages: s.messages } : {}),
  })
}

/** Partial-update the behavior settings section. */
export async function updateBehavior(behavior: BehaviorSettings): Promise<void> {
  await call(SVC.settings, 'UpdateSettings', { behavior })
}

/** Partial-update the messages settings section. */
export async function updateMessageSettings(messages: Record<string, unknown>): Promise<void> {
  await call(SVC.settings, 'UpdateSettings', { messages })
}

/** Read the current user settings (behavior section included). */
export async function getSettings(): Promise<{
  settings?: { behavior?: BehaviorSettings; messages?: Record<string, unknown> }
}> {
  return call(SVC.settings, 'GetSettings', {})
}

/**
 * Publish a raw (non-proto) message. `data` is sent as-is (string). Useful for
 * seeding stream messages that the UI then lists/deletes/exports.
 */
export async function publishRaw(
  connectionId: string,
  subject: string,
  subjectPattern: string,
  data: string,
): Promise<void> {
  const res = await call<{ error?: string }>(SVC.publish, 'PublishMessage', {
    connectionId,
    subject,
    subjectPattern,
    data,
  })
  if (res.error) throw new Error(res.error)
}

/** Publishes the exact bytes, with headers that may have several values. */
export async function publishBytes(connectionId: string, subject: string, bytes: Uint8Array, headers: Record<string, string[]> = {}): Promise<void> {
  const res = await call<{ error?: string }>(SVC.publish, 'PublishMessage', {
    connectionId,
    subject,
    raw: Buffer.from(bytes).toString('base64'),
    headers: Object.entries(headers).map(([name, values]) => ({ name, values })),
  })
  if (res.error) throw new Error(res.error)
}

/** The stored payload in base64 and the headers of a message. */
export async function storedMessage(
  connectionId: string,
  streamName: string,
  sequence: number,
): Promise<{ data: string; headers: Record<string, string[]> }> {
  const { message } = await call<{ message: { dataBase64?: string; headers?: { name: string; values: string[] }[] } }>(
    SVC.messages,
    'GetMessage',
    { connectionId, streamName, sequence: String(sequence) },
  )
  return { data: message.dataBase64 ?? '', headers: Object.fromEntries((message.headers ?? []).map(({ name, values }) => [name, values])) }
}

/** Read a single message's sequence, subject and publish timestamp (RFC3339). */
export async function getMessageAt(
  connectionId: string,
  streamName: string,
  sequence: number,
): Promise<{ sequence: number; subject: string; timestamp: string; text: string }> {
  const res = await call<{ message?: { sequence?: string; subject?: string; timestamp?: string; dataBase64?: string } }>(
    SVC.messages,
    'GetMessage',
    { connectionId, streamName, sequence: String(sequence) },
  )
  const m = res.message ?? {}
  return { sequence: Number(m.sequence ?? '0'), subject: m.subject ?? '', timestamp: m.timestamp ?? '', text: Buffer.from(m.dataBase64 ?? '', 'base64').toString() }
}

/**
 * List messages anchored at a publish time (jump-to-time). `startTime` is an
 * RFC3339 string. Returns the resolved page (sequences ascending in forward).
 */
export async function listMessagesByTime(
  connectionId: string,
  streamName: string,
  startTime: string,
  direction: 'DIRECTION_FORWARD' | 'DIRECTION_BACKWARD' = 'DIRECTION_FORWARD',
  limit = 10,
): Promise<Array<{ sequence: number; subject: string }>> {
  const res = await call<{ messages?: Array<{ sequence?: string; subject?: string }> }>(
    SVC.messages,
    'ListMessages',
    { connectionId, streamName, startTime, direction, limit: String(limit) },
  )
  return (res.messages ?? []).map((m) => ({ sequence: Number(m.sequence ?? '0'), subject: m.subject ?? '' }))
}

/** Return the current last sequence number of a stream (0 if empty). */
export async function streamLastSeq(connectionId: string, streamName: string): Promise<number> {
  const res = await call<{ stream?: { state?: { lastSeq?: string } } }>(
    SVC.streams,
    'GetStream',
    { connectionId, streamName },
  )
  return Number(res.stream?.state?.lastSeq ?? '0')
}

/** Return the number of present (non-deleted) messages in a stream. */
export async function streamMessageCount(connectionId: string, streamName: string): Promise<number> {
  const res = await call<{ stream?: { state?: { msgs?: string } } }>(
    SVC.streams,
    'GetStream',
    { connectionId, streamName },
  )
  return Number(res.stream?.state?.msgs ?? '0')
}

/** True if a message at the given sequence still exists in the stream. */
export async function messageExists(
  connectionId: string,
  streamName: string,
  sequence: number,
): Promise<boolean> {
  try {
    await call(SVC.messages, 'GetMessage', {
      connectionId,
      streamName,
      sequence: String(sequence),
    })
    return true
  } catch (e) {
    if (e instanceof ConnectError && /not.?found/i.test(e.message)) return false
    throw e
  }
}

/** Delete all subject mappings whose pattern starts with the given prefix. */
export async function deleteMappingsByPrefix(prefix: string): Promise<void> {
  const res = await call<{ mappings?: Array<{ id: string; pattern: string }> }>(
    SVC.mappings,
    'ListMappings',
    { pageSize: 1000 },
  )
  for (const m of res.mappings ?? []) {
    if (m.pattern.startsWith(prefix)) {
      await call(SVC.mappings, 'DeleteMapping', { id: m.id })
    }
  }
}

/** True if any subject mapping has the exact pattern. */
export async function mappingExists(pattern: string): Promise<boolean> {
  const res = await call<{ mappings?: Array<{ pattern: string }> }>(
    SVC.mappings,
    'ListMappings',
    { pageSize: 1000 },
  )
  return (res.mappings ?? []).some((m) => m.pattern === pattern)
}

/** Delete all templates whose name starts with the given prefix (test cleanup). */
export async function deleteTemplatesByPrefix(prefix: string): Promise<void> {
  const res = await call<{ templates?: TemplateItem[] }>(
    SVC.templates,
    'ListTemplates',
    { pageSize: 500 },
  )
  for (const t of res.templates ?? []) {
    if (t.name.startsWith(prefix)) {
      await call(SVC.templates, 'DeleteTemplate', { id: t.id })
    }
  }
}

/** Create a Key/Value bucket. */
export async function createKVBucket(connectionId: string, bucket: string, config: Record<string, unknown> = {}): Promise<void> {
  await call(SVC.management, 'CreateKVBucket', { connectionId, config: { bucket, history: 5, ...config } })
}

/** Create an object store, replacing one with the same name. */
export async function recreateObjectBucket(connectionId: string, bucket: string): Promise<void> {
  await deleteObjectBucket(connectionId, bucket)
  await call(SVC.management, 'CreateObjectBucket', { connectionId, config: { bucket } })
}

/** Delete a Key/Value bucket; a missing one is fine. */
export const deleteKVBucket = (connectionId: string, bucket: string) => gone(call(SVC.management, 'DeleteKVBucket', { connectionId, bucket }))

/** Delete an object store; a missing one is fine. */
export const deleteObjectBucket = (connectionId: string, bucket: string) =>
  gone(call(SVC.management, 'DeleteObjectBucket', { connectionId, bucket }))

/** Store JSON under a key, encoded by the server as a Protobuf message. */
export async function putKVProto(
  connectionId: string,
  bucket: string,
  key: string,
  proto: { messageType: string; sourceId: string; json: string },
): Promise<void> {
  await call(SVC.management, 'PutKVKey', { connectionId, bucket, key, proto })
}

/** Store the bytes as they are under a key. */
export async function putKVBytes(connectionId: string, bucket: string, key: string, bytes: number[]): Promise<void> {
  await call(SVC.management, 'PutKVKey', { connectionId, bucket, key, value: Buffer.from(bytes).toString('base64') })
}

/** The bytes stored under a key. */
export async function getKVBytes(connectionId: string, bucket: string, key: string): Promise<number[]> {
  const res = await call<{ entry?: { value?: string } }>(SVC.management, 'GetKVKey', { connectionId, bucket, key })
  return [...Buffer.from(res.entry?.value ?? '', 'base64')]
}

/** Create a stream with exactly this configuration, replacing one with the same name. */
export async function recreateStream(connectionId: string, name: string, config: Record<string, unknown>): Promise<void> {
  await deleteStream(connectionId, name)
  await call(SVC.management, 'CreateStream', { connectionId, name, ...config })
}

/** Delete a stream; a missing one is fine. */
export const deleteStream = (connectionId: string, name: string) => gone(call(SVC.management, 'DeleteStream', { connectionId, streamName: name }))

export async function publishCore(connectionId: string, subject: string, data: string): Promise<void> {
  const res = await call<{ error?: string }>(SVC.publish, 'PublishMessage', {
    connectionId,
    subject,
    data,
    core: true,
  })
  if (res.error) throw new Error(res.error)
}

export async function requestReply(connectionId: string, subject: string, data: string, timeoutSeconds: number): Promise<string> {
  const res = await call<{ data?: string }>(SVC.publish, 'RequestMessage', {
    connectionId,
    subject,
    data,
    timeout: `${timeoutSeconds}s`,
  })
  return atob(res.data ?? '')
}

export async function createPushConsumer(
  connectionId: string,
  streamName: string,
  name: string,
  filterSubject: string,
  deliverSubject: string,
): Promise<void> {
  try {
    await call(SVC.management, 'CreateConsumer', {
      connectionId,
      streamName,
      name,
      filterSubject,
      deliverSubject,
    })
  } catch (e) {
    if (!(e instanceof ConnectError && /exist|in use|already/i.test(e.message))) throw e
  }
}

/** Delete a consumer; a missing one is fine. */
export const deleteConsumer = (connectionId: string, streamName: string, consumerName: string) =>
  gone(call(SVC.management, 'DeleteConsumer', { connectionId, streamName, consumerName }))

/** Copy a connection (credentials included) as a read-only one with a red PROD label. */
export async function ensureReadOnlyCopy(sourceId: string, name: string): Promise<string> {
  const res = await call<{ connections?: SavedConnection[] }>(SVC.connections, 'ListConnections', { pageSize: 500 })
  const stale = (res.connections ?? []).find((c) => c.name === name)
  if (stale) await call(SVC.connections, 'DeleteConnection', { id: stale.id })
  const copy = await call<{ connection: SavedConnection }>(SVC.connections, 'DuplicateConnection', { id: sourceId, name })
  const id = copy.connection.id
  await call(SVC.connections, 'UpdateConnection', { id, readOnly: true, label: { text: 'PROD', color: 'LABEL_COLOR_RED' } })
  return id
}

/** Delete every saved connection whose name starts with the prefix. */
export async function deleteConnectionsByPrefix(prefix: string): Promise<void> {
  const res = await call<{ connections?: SavedConnection[] }>(SVC.connections, 'ListConnections', { pageSize: 500 })
  for (const c of res.connections ?? []) {
    if (c.name.startsWith(prefix)) await call(SVC.connections, 'DeleteConnection', { id: c.id })
  }
}

export async function deleteBookmarks(connectionId: string): Promise<void> {
  const { bookmarks } = await call<{ bookmarks?: Array<{ id: string }> }>(SVC.bookmarks, 'ListBookmarks', { connectionId })
  for (const { id } of bookmarks ?? []) await call(SVC.bookmarks, 'DeleteBookmark', { id })
}

export const b64 = (s: string | Uint8Array): string =>
  Buffer.from(typeof s === 'string' ? Buffer.from(s, 'utf8') : s).toString('base64')
export const unb64 = (s: string): Buffer => Buffer.from(s, 'base64')

// Connections
export async function listConnections(pageSize = 500): Promise<SavedConnection[]> {
  const r = await call<{ connections?: SavedConnection[] }>(SVC.connections, 'ListConnections', { pageSize })
  return r.connections ?? []
}
export async function getConnectionId(name = 'local'): Promise<string> {
  return (await findConnectionByName(name)).id
}
export const createConnection = (body: Record<string, unknown>) =>
  call<{ connection?: SavedConnection }>(SVC.connections, 'CreateConnection', body)
export const updateConnection = (body: Record<string, unknown>) =>
  call<{ connection?: SavedConnection }>(SVC.connections, 'UpdateConnection', body)
export const deleteConnection = (id: string) => call(SVC.connections, 'DeleteConnection', { id })
export const duplicateConnection = (id: string, name: string) =>
  call<{ connection?: SavedConnection }>(SVC.connections, 'DuplicateConnection', { id, name })
export const testConnection = (body: Record<string, unknown>) =>
  call<Record<string, unknown>>(SVC.connections, 'TestConnection', body)

// Streams / Management
export interface StreamCreateOpts {
  description?: string
  subjects?: string[]
  retention?: number // 0=limits 1=interest 2=workqueue
  storage?: number // 0=file 1=memory
  discard?: number // 0=old 1=new
  maxMsgs?: string
  maxBytes?: string
  maxAge?: string // duration e.g. "3600s"
  maxMsgsPerSubject?: string
  maxMsgSize?: number
  maxConsumers?: number
  duplicates?: string
  denyDelete?: boolean
  denyPurge?: boolean
  allowDirect?: boolean
  discardNewPerSubject?: boolean
  allowMsgTtl?: boolean
  metadata?: Record<string, string>
  [k: string]: unknown
}
export const createStream = (connectionId: string, name: string, opts: StreamCreateOpts = {}) =>
  call<{ stream?: unknown }>(SVC.management, 'CreateStream', { connectionId, name, ...opts })
export const updateStream = (connectionId: string, streamName: string, opts: Record<string, unknown>) =>
  call(SVC.management, 'UpdateStream', { connectionId, streamName, ...opts })
export const purgeStream = (connectionId: string, streamName: string, opts: { filter?: string; sequence?: string; keep?: string } = {}) =>
  call<{ purged?: string }>(SVC.management, 'PurgeStream', { connectionId, streamName, ...opts })
export const sealStream = (connectionId: string, streamName: string) =>
  call(SVC.management, 'SealStream', { connectionId, streamName })
export const deleteMessage = (connectionId: string, streamName: string, sequence: number, secure = false) =>
  call(SVC.management, 'DeleteMessage', { connectionId, streamName, sequence: String(sequence), secure })

export const listStreams = (connectionId: string) =>
  call<{ streams?: Array<{ config?: { name?: string } }> }>(SVC.streams, 'ListStreams', { connectionId })
export const getStream = (connectionId: string, streamName: string) =>
  call<{ stream?: { config?: Record<string, unknown>; state?: Record<string, unknown> } }>(SVC.streams, 'GetStream', { connectionId, streamName })
export async function streamExists(connectionId: string, streamName: string): Promise<boolean> {
  try {
    await getStream(connectionId, streamName)
    return true
  } catch (e) {
    if (e instanceof ConnectError && /not.?found/i.test(e.message)) return false
    throw e
  }
}
// Consumers
export interface ConsumerOpts {
  description?: string
  deliverPolicy?: number // 0=all 1=last 2=new 3=byStartSeq 4=byStartTime 5=lastPerSubject
  optStartSeq?: string
  optStartTime?: string
  ackPolicy?: number // 0=explicit 1=none 2=all
  ackWait?: string
  maxDeliver?: number
  filterSubject?: string
  filterSubjects?: string[]
  replayPolicy?: number
  maxAckPending?: number
  deliverSubject?: string // push consumer when set
  deliverGroup?: string
  headersOnly?: boolean
  [k: string]: unknown
}
export const createConsumer = (connectionId: string, streamName: string, name: string, opts: ConsumerOpts = {}) =>
  call<{ consumer?: unknown }>(SVC.management, 'CreateConsumer', { connectionId, streamName, name, ...opts })
export const listConsumers = (connectionId: string, streamName: string) =>
  call<{ consumers?: Array<{ name?: string; config?: Record<string, unknown> }> }>(SVC.management, 'ListConsumers', { connectionId, streamName })
export const pauseConsumer = (connectionId: string, streamName: string, consumerName: string, pauseUntil: string) =>
  call<{ paused?: boolean; pauseUntil?: string }>(SVC.management, 'PauseConsumer', { connectionId, streamName, consumerName, pauseUntil })
export const resumeConsumer = (connectionId: string, streamName: string, consumerName: string) =>
  call<{ paused?: boolean }>(SVC.management, 'ResumeConsumer', { connectionId, streamName, consumerName })
// Messages
export interface ListMessagesOpts {
  subjectFilter?: string
  direction?: 'DIRECTION_FORWARD' | 'DIRECTION_BACKWARD' | 'DIRECTION_UNSPECIFIED'
  startSeq?: string
  limit?: string
  maxPayloadBytes?: number
  startTime?: string // RFC3339
}
export interface NatsMessage {
  sequence?: string
  subject?: string
  // ListMessages/GetMessage return the payload as base64 under `dataBase64`.
  dataBase64?: string
  dataSize?: number
  truncated?: boolean
  timestamp?: string
  headers?: { name: string; values: string[] }[]
  contentType?: string
  decoding?: { status?: string; messageType?: string; data?: string; error?: string }
  [k: string]: unknown
}
/** Decode a NatsMessage payload (base64) to a UTF-8 string. */
export const msgText = (m: NatsMessage): string => (m.dataBase64 ? unb64(m.dataBase64).toString('utf8') : '')
export async function listMessages(connectionId: string, streamName: string, opts: ListMessagesOpts = {}): Promise<{ messages: NatsMessage[]; hasMore: boolean; nextSeq: string }> {
  const r = await call<{ messages?: NatsMessage[]; hasMore?: boolean; nextSeq?: string }>(SVC.messages, 'ListMessages', { connectionId, streamName, ...opts })
  return { messages: r.messages ?? [], hasMore: !!r.hasMore, nextSeq: r.nextSeq ?? '0' }
}
/** SearchMessages is server-streaming: Connect JSON frames each message as a flag byte, a length and the JSON. */
export async function searchMessages(connectionId: string, streamName: string, opts: { text: string; regex?: boolean }): Promise<NatsMessage[]> {
  const body = Buffer.from(JSON.stringify({ connectionId, streamName, ...opts }))
  const frame = Buffer.alloc(5 + body.length)
  frame.writeUInt32BE(body.length, 1)
  body.copy(frame, 5)
  const res = await fetch(`${backend()}/${SVC.messages}/SearchMessages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/connect+json' },
    body: frame,
  })
  const buf = Buffer.from(await res.arrayBuffer())
  const found: NatsMessage[] = []
  for (let at = 0; at + 5 <= buf.length; ) {
    const flags = buf[at]
    const len = buf.readUInt32BE(at + 1)
    const msg = JSON.parse(buf.subarray(at + 5, at + 5 + len).toString('utf8')) as { matches?: { messages?: NatsMessage[] }; error?: { message?: string } }
    at += 5 + len
    if (flags & 0x02) {
      if (msg.error) throw new ConnectError('search', msg.error.message ?? 'search failed')
      continue
    }
    found.push(...(msg.matches?.messages ?? []))
  }
  return found
}

export const getMessage = (connectionId: string, streamName: string, sequence: number) =>
  call<{ message?: NatsMessage }>(SVC.messages, 'GetMessage', { connectionId, streamName, sequence: String(sequence) })

// Publish
export interface PublishAnswer {
  error?: string
  stream?: string
  sequence?: string
  duplicate?: boolean
}

export async function publish(connectionId: string, subject: string, subjectPattern: string, data: string, headers?: Record<string, string>): Promise<PublishAnswer> {
  const r = await call<PublishAnswer>(SVC.publish, 'PublishMessage', { connectionId, subject, subjectPattern, data, ...(headers ? { headers: Object.entries(headers).map(([name, value]) => ({ name, values: [value] })) } : {}) })
  return r
}

// KV
export const listKVBuckets = (connectionId: string) =>
  call<{ buckets?: Array<{ bucket?: string; history?: number; values?: string }> }>(SVC.management, 'ListKVBuckets', { connectionId })
export const putKVKey = (connectionId: string, bucket: string, key: string, value: string, revision = 0) =>
  call<{ revision?: string }>(SVC.management, 'PutKVKey', { connectionId, bucket, key, value: b64(value), ...(revision ? { revision: String(revision) } : {}) })
// NOTE: entry.value is base64-encoded in the JSON response; use kvText() to decode.
export const getKVKey = (connectionId: string, bucket: string, key: string) =>
  call<{ entry?: { value?: string; revision?: string; operation?: string } }>(SVC.management, 'GetKVKey', { connectionId, bucket, key })
/** Decode a base64 KV entry value to a UTF-8 string. */
export const kvText = (entry?: { value?: string }): string => (entry?.value ? unb64(entry.value).toString('utf8') : '')
export const listKVKeys = (connectionId: string, bucket: string) =>
  call<{ keys?: { name: string; operation: string }[] }>(SVC.management, 'ListKVKeys', { connectionId, bucket })
export const getKVKeyHistory = (connectionId: string, bucket: string, key: string) =>
  call<{ entries?: Array<{ value?: string; revision?: string; operation?: string }> }>(SVC.management, 'GetKVKeyHistory', { connectionId, bucket, key })
export const deleteKVKey = (connectionId: string, bucket: string, key: string) =>
  call(SVC.management, 'DeleteKVKey', { connectionId, bucket, key })
export const purgeKVKey = (connectionId: string, bucket: string, key: string) =>
  call(SVC.management, 'PurgeKVKey', { connectionId, bucket, key })
// Object store
export interface ObjectBucketConfig {
  bucket: string
  description?: string
  maxBytes?: string
  ttl?: string
  storage?: number
  [k: string]: unknown
}
export const createObjectBucket = (connectionId: string, config: ObjectBucketConfig) =>
  call<{ bucket?: unknown }>(SVC.management, 'CreateObjectBucket', { connectionId, config })
export const sealObjectBucket = (connectionId: string, bucket: string) =>
  call(SVC.management, 'SealObjectBucket', { connectionId, bucket })
/** Uploads an object over HTTP, as the pages do. */
export async function putObject(connection: string, bucket: string, name: string, data: string | Uint8Array<ArrayBuffer>, description = ''): Promise<void> {
  const query = new URLSearchParams({ connection, bucket, name, description })
  const res = await fetch(`${backend()}/api/objects?${query}`, { method: 'PUT', body: data })
  if (!res.ok) throw new ConnectError(String(res.status), ((await res.json()) as { message: string }).message)
}
export const getObject = (connectionId: string, bucket: string, name: string) =>
  call<{ info?: { size?: string; chunks?: number; digest?: string }; data?: string }>(SVC.management, 'GetObject', { connectionId, bucket, name })
export const listObjects = (connectionId: string, bucket: string) =>
  call<{ objects?: Array<{ name?: string; size?: string; chunks?: number; deleted?: boolean }> }>(SVC.management, 'ListObjects', { connectionId, bucket })
export const deleteObject = (connectionId: string, bucket: string, name: string) =>
  call(SVC.management, 'DeleteObject', { connectionId, bucket, name })
// Mappings
export const listMappings = (pageSize = 1000) =>
  call<{ mappings?: Array<{ id: string; pattern: string; messageType?: string; sourceId?: string }> }>(SVC.mappings, 'ListMappings', { pageSize })
export const createMapping = (body: { pattern: string; messageType: string; sourceId?: string }) =>
  call<{ mapping?: { id: string } }>(SVC.mappings, 'CreateMapping', body)
export const deleteMapping = (id: string) => call(SVC.mappings, 'DeleteMapping', { id })

// Templates
export const listTemplates = (pageSize = 500) =>
  call<{ templates?: Array<{ id: string; name: string; data?: string }> }>(SVC.templates, 'ListTemplates', { pageSize })
export const createTemplate = (body: Record<string, unknown>) =>
  call<{ template?: { id: string } }>(SVC.templates, 'CreateTemplate', body)
export const deleteTemplate = (id: string) => call(SVC.templates, 'DeleteTemplate', { id })

// Proto sources / registry / codec
export const listSources = (pageSize = 500) =>
  call<{ sources?: Array<{ id: string; name: string; sourceType?: string }> }>(SVC.sources, 'ListSources', { pageSize })
export const createSource = (body: Record<string, unknown>) =>
  call<{ source?: { id: string } }>(SVC.sources, 'CreateSource', body)
export const refreshSource = (sourceId: string) => call(SVC.sources, 'RefreshSource', { sourceId })
export const deleteSource = (id: string) => call(SVC.sources, 'DeleteSource', { id })
export const listTypes = (body: Record<string, unknown>) =>
  call<{ types?: Array<{ fullName?: string; kind?: string }> }>(SVC.registry, 'ListTypes', body)
export const decodeMessage = (body: Record<string, unknown>) => call<Record<string, unknown>>(SVC.codec, 'DecodeMessage', body)
// ValidateJson lives on PublishService (not CodecService).
export const validateJson = (body: Record<string, unknown>) => call<Record<string, unknown>>(SVC.publish, 'ValidateJson', body)

// Settings / History / Workspace / Stats
export const updateSettings = (body: Record<string, unknown>) => call(SVC.settings, 'UpdateSettings', body)
export const listPublishHistory = (body: Record<string, unknown> = { pageSize: 100 }) =>
  call<{ entries?: unknown[] }>(SVC.history, 'ListPublishHistory', body)
export const exportWorkspace = (body: Record<string, unknown> = {}) => call<Record<string, unknown>>(SVC.workspace, 'ExportWorkspace', body)
export const importWorkspace = (body: Record<string, unknown>) => call<Record<string, unknown>>(SVC.workspace, 'ImportWorkspace', body)
export const validateWorkspace = (body: Record<string, unknown>) => call<Record<string, unknown>>(SVC.workspace, 'ValidateWorkspace', body)
export const listSections = () => call<{ sections?: unknown[] }>(SVC.workspace, 'ListSections', {})
