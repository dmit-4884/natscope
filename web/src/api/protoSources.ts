import { tsToMillis } from '@/utils/timestamp'
import type {
  ProtoSource as ProtoSourceProto,
  CompileDiagnostic as PbDiagnostic,
  ProtoRef as PbRef,
  SchemaRevision as PbRevision,
} from '../gen/types/proto/proto_source_pb'
import { SourceType, RefKind } from '../gen/types/proto/proto_source_pb'
import type { CompileOutcome as PbOutcome } from '../gen/services/grpc/proto/v1/sources/proto_sources_service_pb'
import { sourcesClient } from './grpc/clients'

export type ProtoSourceType = 'git' | 'local' | 'upload' | 'bsr'

/** Snapshot of the most recent compile attempt — server-populated only. */
interface ProtoCompileResult {
  at: number
  ok: boolean
  error?: string
  messageCount: number
  fileCount: number
  diagnostics: CompileDiagnostic[]
  roots: string[]
  rootsOrigin: 'manual' | 'buf' | 'inferred' | ''
}

export interface ProtoSource {
  id: string
  name: string
  repository: string
  sourceType: ProtoSourceType
  localPath?: string
  watcherEnabled: boolean
  enabled: boolean
  // Manual import roots; non-empty disables auto-detection, empty = auto.
  importRoots?: string[]
  // Slash-relative prefixes excluded from compilation (e.g. "pb", "gen").
  excludePrefixes?: string[]
  lastCompile?: ProtoCompileResult
  selectedRef?: ProtoRef
  activeSchema?: SchemaRevision
  /** Whether an access token for the server of the repository is stored. */
  hasToken?: boolean
  /** The stored token is gone from the secret vault; the server leaves the repository alone until it is entered again or removed. */
  secretsMissing?: boolean
  /** A schema of the source is being fetched or compiled right now. */
  building?: boolean
  /** Why changes in the watched directory go unnoticed; empty while they do not. */
  watchProblem?: string
  created_at: number
  updated_at?: number
}

type RefKindName = 'tag' | 'branch' | 'commit' | 'label'

export interface ProtoRef {
  name: string
  kind: RefKindName
  revision: string
}

export interface SchemaRevision {
  revision: string
  fingerprint: string
  compiledAt: number
  messageCount: number
  active: boolean
}

export interface CompileDiagnostic {
  severity: 'error' | 'warning' | 'info'
  file: string
  line: number
  column: number
  message: string
  missingImport?: string
  hint?: string
}

export interface CompileOutcome {
  valid: boolean
  messageTypes: number
  fileDescriptors: number
  diagnostics: CompileDiagnostic[]
}

export interface SourceUpdateResult {
  source: ProtoSource
  outcome: CompileOutcome
}

export type SchemaUploadContent =
  | { kind: 'files'; files: Array<{ path: string; content: string }> }
  | { kind: 'descriptorSet'; data: Uint8Array }

export interface ProtoSourcesList {
  items: ProtoSource[]
  next_cursor?: string
  total_count?: number
}

export interface CreateProtoSourceRequest {
  name: string
  sourceType: ProtoSourceType
  repository?: string
  token?: string
  localPath?: string
  watcherEnabled?: boolean
  importRoots?: string[]
  excludePrefixes?: string[]
  /** The schema of an upload source. */
  upload?: SchemaUploadContent
}

export interface UpdateProtoSourceRequest {
  name?: string
  /** One on another server drops the stored token. */
  repository?: string
  /** An empty one removes the stored token. */
  token?: string
  localPath?: string
  importRoots?: string[]
  excludePrefixes?: string[]
}

function sourceTypeFromProto(st: SourceType): ProtoSourceType {
  switch (st) {
    case SourceType.LOCAL:
      return 'local'
    case SourceType.UPLOAD:
      return 'upload'
    case SourceType.BSR:
      return 'bsr'
    case SourceType.GIT:
    case SourceType.UNSPECIFIED:
    default:
      return 'git'
  }
}

function sourceTypeToProto(st: ProtoSourceType): SourceType {
  switch (st) {
    case 'local':
      return SourceType.LOCAL
    case 'upload':
      return SourceType.UPLOAD
    case 'bsr':
      return SourceType.BSR
    case 'git':
    default:
      return SourceType.GIT
  }
}

function toProtoSource(p: ProtoSourceProto): ProtoSource {
  return {
    id: p.id,
    name: p.name,
    repository: p.repository,
    sourceType: sourceTypeFromProto(p.sourceType),
    localPath: p.localPath,
    watcherEnabled: p.watcherEnabled,
    enabled: p.enabled,
    importRoots: p.importRoots ?? [],
    excludePrefixes: p.excludePrefixes ?? [],
    lastCompile: p.lastCompile
      ? {
          at: Number(p.lastCompile.at),
          ok: p.lastCompile.ok,
          error: p.lastCompile.error || undefined,
          messageCount: p.lastCompile.messageCount,
          fileCount: p.lastCompile.fileCount,
          diagnostics: (p.lastCompile.diagnostics ?? []).map(fromPbDiagnostic),
          roots: p.lastCompile.roots ?? [],
          rootsOrigin: (p.lastCompile.rootsOrigin ?? '') as ProtoCompileResult['rootsOrigin'],
        }
      : undefined,
    selectedRef: p.selectedRef ? fromPbRef(p.selectedRef) : undefined,
    activeSchema: p.activeSchema ? fromPbRevision(p.activeSchema) : undefined,
    hasToken: p.hasToken,
    secretsMissing: p.secretsMissing,
    building: p.building,
    watchProblem: p.watchProblem,
    created_at: tsToMillis(p.createdAt),
    updated_at: tsToMillis(p.updatedAt) || undefined,
  }
}

function fromPbRef(r: PbRef): ProtoRef {
  const kinds: Partial<Record<RefKind, RefKindName>> = {
    [RefKind.BRANCH]: 'branch',
    [RefKind.COMMIT]: 'commit',
    [RefKind.LABEL]: 'label',
  }
  const kind = kinds[r.kind] ?? 'tag'
  return { name: r.name, kind, revision: r.revision }
}

function fromPbRevision(r: PbRevision): SchemaRevision {
  return {
    revision: r.revision,
    fingerprint: r.fingerprint,
    compiledAt: Number(r.compiledAt),
    messageCount: r.messageCount,
    active: r.active,
  }
}

function fromPbOutcome(o: PbOutcome | undefined): CompileOutcome {
  return {
    valid: o?.valid ?? false,
    messageTypes: o?.messageTypes ?? 0,
    fileDescriptors: o?.fileDescriptors ?? 0,
    diagnostics: (o?.diagnostics ?? []).map(fromPbDiagnostic),
  }
}


function fromPbDiagnostic(d: PbDiagnostic): CompileDiagnostic {
  return {
    severity: d.severity === 'warning' ? 'warning' : d.severity === 'info' ? 'info' : 'error',
    file: d.file,
    line: d.line,
    column: d.column,
    message: d.message,
    missingImport: d.missingImport || undefined,
    hint: d.hint || undefined,
  }
}

// Proto Sources CRUD

export async function getProtoSources(): Promise<ProtoSourcesList> {
  const items: ProtoSource[] = []
  let pageToken = ''
  for (let page = 0; page < 100; page++) {
    const response = await sourcesClient.listSources({
      pageSize: 500,
      pageToken,
    })
    for (const s of response.sources) {
      items.push(toProtoSource(s))
    }
    if (!response.nextPageToken) break
    pageToken = response.nextPageToken
  }
  return { items }
}

export async function getProtoSource(id: string): Promise<ProtoSource> {
  const response = await sourcesClient.getSource({ id })
  return toProtoSource(response.source!)
}

/** The files or the set as both calls that upload take it. */
function uploadToProto(upload: SchemaUploadContent) {
  return upload.kind === 'files'
    ? { case: 'files' as const, value: { files: upload.files } }
    : { case: 'descriptorSet' as const, value: upload.data }
}

/** There is no source when the schema it was to be created with does not compile; the outcome says why. */
export async function createProtoSource(data: CreateProtoSourceRequest): Promise<{ source?: ProtoSource; outcome?: CompileOutcome }> {
  const response = await sourcesClient.createSource({
    name: data.name,
    sourceType: sourceTypeToProto(data.sourceType),
    repository: data.repository,
    token: data.token,
    localPath: data.localPath,
    watcherEnabled: data.watcherEnabled,
    importRoots: data.importRoots ?? [],
    excludePrefixes: data.excludePrefixes ?? [],
    content: data.upload && uploadToProto(data.upload),
  })
  return { source: response.source && toProtoSource(response.source), outcome: response.outcome && fromPbOutcome(response.outcome) }
}

/** An empty list means "leave unchanged" to the server; one empty string clears the stored list. */
function replacementList(list: string[] | undefined): string[] {
  if (!list) return []
  return list.length > 0 ? list : ['']
}

export async function updateProtoSource(
  id: string,
  data: UpdateProtoSourceRequest,
): Promise<ProtoSource> {
  const response = await sourcesClient.updateSource({
    id,
    name: data.name,
    repository: data.repository,
    token: data.token,
    localPath: data.localPath,
    importRoots: replacementList(data.importRoots),
    excludePrefixes: replacementList(data.excludePrefixes),
  })
  return toProtoSource(response.source!)
}

export async function deleteProtoSource(id: string): Promise<void> {
  await sourcesClient.deleteSource({
    id,
  })
}

// Enabled / Watcher toggles

export async function setSourceEnabled(sourceId: string, enabled: boolean): Promise<ProtoSource> {
  const response = await sourcesClient.setEnabled({ sourceId, enabled })
  return toProtoSource(response.source!)
}

export async function setWatcher(sourceId: string, enabled: boolean): Promise<ProtoSource> {
  const response = await sourcesClient.setWatcher({ sourceId, enabled })
  return toProtoSource(response.source!)
}

export async function refreshSource(sourceId: string): Promise<SourceUpdateResult> {
  const response = await sourcesClient.refreshSource({ sourceId })
  return { source: toProtoSource(response.source!), outcome: fromPbOutcome(response.outcome) }
}

// Validate local path

export async function validateLocalPath(path: string): Promise<{ valid: boolean; protoFileCount: number; error?: string }> {
  const response = await sourcesClient.validateLocalPath({ path })
  return {
    valid: response.valid,
    protoFileCount: response.protoFileCount,
    error: response.error,
  }
}

// Validate repository

export interface RepositoryProbe {
  repository: string
  sourceType: ProtoSourceType
  /** The token to try; undefined takes the one stored for `sourceId`, if it belongs to the server of the repository. */
  token?: string
  sourceId?: string
}

export async function validateRepository({ repository, sourceType, token, sourceId }: RepositoryProbe): Promise<{ valid: boolean; error?: string }> {
  const response = await sourcesClient.validateRepository({ repository, token, sourceType: sourceTypeToProto(sourceType), sourceId })
  return {
    valid: response.valid,
    error: response.error,
  }
}

export async function listSourceRefs(sourceId: string): Promise<ProtoRef[]> {
  const response = await sourcesClient.listRefs({ sourceId })
  return response.refs.map(fromPbRef)
}

export async function selectSourceRef(sourceId: string, ref: string): Promise<SourceUpdateResult> {
  const response = await sourcesClient.selectRef({ sourceId, ref })
  return { source: toProtoSource(response.source!), outcome: fromPbOutcome(response.outcome) }
}

export async function uploadSchema(sourceId: string, content: SchemaUploadContent): Promise<SourceUpdateResult> {
  const response = await sourcesClient.uploadSchema({ sourceId, content: uploadToProto(content) })
  return { source: toProtoSource(response.source!), outcome: fromPbOutcome(response.outcome) }
}

export async function listSourceRevisions(sourceId: string): Promise<SchemaRevision[]> {
  const response = await sourcesClient.listRevisions({ sourceId })
  return response.revisions.map(fromPbRevision)
}

/** Two texts that change with the sources and with the schemas payloads decode with. */
export async function getSourceVersions(signal?: AbortSignal): Promise<{ sources: string; schemas: string }> {
  const { sources, schemas } = await sourcesClient.getVersions({}, { signal })
  return { sources, schemas }
}
