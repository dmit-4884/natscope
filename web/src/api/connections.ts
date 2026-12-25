import type { MessageInitShape } from '@bufbuild/protobuf'
import { tsToMillis, durToMillis, millisToDur } from '@/utils/timestamp'
import type { SavedConnection as ProtoSavedConnection } from '../gen/types/nats/nats_connection_pb'
import { AuthMethod as ProtoAuthMethod, LabelColor as ProtoLabelColor } from '../gen/types/nats/nats_connection_pb'
import type { AuthConfig, TlsConfig, ConnectionConfig, ReconnectConfig, PingConfig } from '../gen/types/nats/nats_connection_pb'
import {
  ConnectionCheckStatus as ProtoCheckStatus,
  ConnectionCheckStep as ProtoCheckStep,
  SidebarSection as ProtoSidebarSection,
  type ServerTestResult,
  type TestConnectionResponse,
  type UpdateSidebarLayoutRequestSchema,
} from '../gen/services/grpc/nats/v1/connections/nats_connections_service_pb'
import { connectionsClient } from './grpc/clients'

export type { ServerTestResult, TestConnectionResponse }

/** Domain-level auth method; proto enum stays internal. */
export type AuthMethod = 'none' | 'userpass' | 'token' | 'nkey' | 'credentials'

const PROTO_TO_DOMAIN_AUTH_METHOD: Record<ProtoAuthMethod, AuthMethod> = {
  [ProtoAuthMethod.UNSPECIFIED]: 'none',
  [ProtoAuthMethod.USER_PASSWORD]: 'userpass',
  [ProtoAuthMethod.TOKEN]: 'token',
  [ProtoAuthMethod.NKEY]: 'nkey',
  [ProtoAuthMethod.CREDENTIALS]: 'credentials',
}

export type LabelColor = 'gray' | 'blue' | 'green' | 'amber' | 'red'

export interface ConnectionLabel {
  text: string
  color: LabelColor
}

const PROTO_TO_LABEL_COLOR: Record<ProtoLabelColor, LabelColor> = {
  [ProtoLabelColor.UNSPECIFIED]: 'gray',
  [ProtoLabelColor.GRAY]: 'gray',
  [ProtoLabelColor.BLUE]: 'blue',
  [ProtoLabelColor.GREEN]: 'green',
  [ProtoLabelColor.AMBER]: 'amber',
  [ProtoLabelColor.RED]: 'red',
}

const LABEL_COLOR_TO_PROTO: Record<LabelColor, ProtoLabelColor> = {
  gray: ProtoLabelColor.GRAY,
  blue: ProtoLabelColor.BLUE,
  green: ProtoLabelColor.GREEN,
  amber: ProtoLabelColor.AMBER,
  red: ProtoLabelColor.RED,
}

function toProtoLabel(label: ConnectionLabel | null | undefined) {
  if (label === undefined) return undefined
  if (label === null) return { text: '', color: ProtoLabelColor.UNSPECIFIED }
  return { text: label.text, color: LABEL_COLOR_TO_PROTO[label.color] }
}

/** Most recent server probe (server-populated, never client). */
interface ConnectionMeta {
  lastTestedAt: number
  lastSuccess: boolean
  lastRttMs?: number
  serverVersion?: string
  serverName?: string
  serverId?: string
  clusterName?: string
  maxPayload?: number
  jetstreamEnabled?: boolean
  connectedUrl?: string
  lastError?: string
}

export interface SavedConnection {
  id: string
  name: string
  description?: string
  urls: string[]
  auth?: {
    method: AuthMethod
    username?: string
    // Secret values are input-only and never returned by the server; the has*
    // flags below report whether a secret is stored.
    password?: string
    token?: string
    nkeySeed?: string
    credentials?: string
    jwt?: string
    hasPassword: boolean
    hasToken: boolean
    hasNkeySeed: boolean
    hasCredentials: boolean
    /** A JWT kept apart from its seed, as nats CLI contexts have it. The method is credentials then. */
    hasJwt: boolean
  }
  tls?: {
    caCert?: string
    clientCert?: string
    clientKey?: string
    skipVerify: boolean
    tlsFirst: boolean
    hasClientKey: boolean
  }
  connection?: {
    connectTimeout?: number
    connectionName?: string
    inboxPrefix?: string
    noEcho: boolean
    noRandomize: boolean
    ignoreDiscoveredServers: boolean
    jetstreamDomain?: string
    jetstreamApiPrefix?: string
  }
  reconnect?: {
    maxReconnects?: number
    reconnectWait?: number
    reconnectBufSize?: number
    retryOnFailedConnect: boolean
  }
  ping?: {
    pingInterval?: number
    maxPingsOutstanding?: number
  }
  meta?: ConnectionMeta
  readOnly: boolean
  /** The stored credentials are gone from the secret vault; the server does not connect until they are entered again. */
  secretsMissing?: boolean
  label?: ConnectionLabel
  createdAt: number
  updatedAt: number
}

export interface CreateConnectionRequest {
  name: string
  description?: string
  urls: string[]
  auth?: AuthConfig
  tls?: TlsConfig
  connection?: ConnectionConfig
  reconnect?: ReconnectConfig
  ping?: PingConfig
  readOnly?: boolean
  label?: ConnectionLabel
}

export interface UpdateConnectionRequest {
  name?: string
  description?: string
  urls?: string[]
  auth?: AuthConfig
  tls?: TlsConfig
  connection?: ConnectionConfig
  reconnect?: ReconnectConfig
  ping?: PingConfig
  readOnly?: boolean
  /** `null` removes the label. */
  label?: ConnectionLabel | null
}

export interface TestConnectionRequest {
  urls: string[]
  auth?: AuthConfig
  tls?: TlsConfig
  connection?: ConnectionConfig
  connectTimeout?: number
  /** When set, backend records the probe result into that connection's `meta`. */
  connectionId?: string
}

function toSavedConnection(proto: ProtoSavedConnection): SavedConnection {
  const result: SavedConnection = {
    id: proto.id,
    name: proto.name,
    description: proto.description,
    urls: proto.urls,
    readOnly: proto.readOnly,
    secretsMissing: proto.secretsMissing,
    label: proto.label?.text ? { text: proto.label.text, color: PROTO_TO_LABEL_COLOR[proto.label.color] ?? 'gray' } : undefined,
    createdAt: tsToMillis(proto.createdAt),
    updatedAt: tsToMillis(proto.updatedAt),
  }

  if (proto.auth) {
    result.auth = {
      method: PROTO_TO_DOMAIN_AUTH_METHOD[proto.auth.method] ?? 'none',
      username: proto.auth.username,
      password: proto.auth.password,
      token: proto.auth.token,
      nkeySeed: proto.auth.nkeySeed,
      credentials: proto.auth.credentials,
      jwt: proto.auth.jwt,
      hasPassword: proto.auth.hasPassword,
      hasToken: proto.auth.hasToken,
      hasNkeySeed: proto.auth.hasNkeySeed,
      hasCredentials: proto.auth.hasCredentials,
      hasJwt: proto.auth.hasJwt,
    }
  }

  if (proto.tls) {
    result.tls = {
      caCert: proto.tls.caCert,
      clientCert: proto.tls.clientCert,
      clientKey: proto.tls.clientKey,
      skipVerify: proto.tls.skipVerify,
      tlsFirst: proto.tls.tlsFirst,
      hasClientKey: proto.tls.hasClientKey,
    }
  }

  if (proto.connection) {
    result.connection = {
      connectTimeout: durToMillis(proto.connection.connectTimeout),
      connectionName: proto.connection.connectionName,
      inboxPrefix: proto.connection.inboxPrefix,
      noEcho: proto.connection.noEcho,
      noRandomize: proto.connection.noRandomize,
      ignoreDiscoveredServers: proto.connection.ignoreDiscoveredServers,
      jetstreamDomain: proto.connection.jetstreamDomain,
      jetstreamApiPrefix: proto.connection.jetstreamApiPrefix,
    }
  }

  if (proto.reconnect) {
    result.reconnect = {
      maxReconnects: proto.reconnect.maxReconnects,
      reconnectWait: durToMillis(proto.reconnect.reconnectWait),
      reconnectBufSize: proto.reconnect.reconnectBufSize,
      retryOnFailedConnect: proto.reconnect.retryOnFailedConnect,
    }
  }

  if (proto.ping) {
    result.ping = {
      pingInterval: durToMillis(proto.ping.pingInterval),
      maxPingsOutstanding: proto.ping.maxPingsOutstanding,
    }
  }

  if (proto.meta) {
    result.meta = {
      lastTestedAt: tsToMillis(proto.meta.lastTestedAt),
      lastSuccess: proto.meta.lastSuccess,
      lastRttMs: proto.meta.lastRttMs !== undefined ? Number(proto.meta.lastRttMs) : undefined,
      serverVersion: proto.meta.serverVersion,
      serverName: proto.meta.serverName,
      serverId: proto.meta.serverId,
      clusterName: proto.meta.clusterName,
      maxPayload: proto.meta.maxPayload !== undefined ? Number(proto.meta.maxPayload) : undefined,
      jetstreamEnabled: proto.meta.jetstreamEnabled,
      connectedUrl: proto.meta.connectedUrl,
      lastError: proto.meta.lastError,
    }
  }

  return result
}

export async function getConnections(): Promise<SavedConnection[]> {
  const all: SavedConnection[] = []
  let pageToken = ''
  do {
    const response = await connectionsClient.listConnections({ pageSize: 500, pageToken })
    all.push(...(response.connections || []).map(toSavedConnection))
    pageToken = response.nextPageToken || ''
  } while (pageToken)
  return all
}

export async function createConnection(req: CreateConnectionRequest): Promise<SavedConnection> {
  const response = await connectionsClient.createConnection({
    name: req.name,
    description: req.description,
    urls: req.urls,
    auth: req.auth,
    tls: req.tls,
    connection: req.connection,
    reconnect: req.reconnect,
    ping: req.ping,
    readOnly: req.readOnly,
    label: toProtoLabel(req.label),
  })
  return toSavedConnection(response.connection!)
}

export async function updateConnection(id: string, req: UpdateConnectionRequest): Promise<SavedConnection> {
  const response = await connectionsClient.updateConnection({
    id,
    name: req.name,
    description: req.description,
    urls: req.urls ?? [],
    auth: req.auth,
    tls: req.tls,
    connection: req.connection,
    reconnect: req.reconnect,
    ping: req.ping,
    readOnly: req.readOnly,
    label: toProtoLabel(req.label),
  })
  return toSavedConnection(response.connection!)
}

export async function deleteConnection(id: string): Promise<void> {
  await connectionsClient.deleteConnection({
    id,
  })
}

export async function testConnection(req: TestConnectionRequest): Promise<TestConnectionResponse> {
  return await connectionsClient.testConnection({
    urls: req.urls,
    auth: req.auth,
    tls: req.tls,
    connectTimeout: millisToDur(req.connectTimeout),
    connectionId: req.connectionId,
    connection: req.connection,
  })
}

export async function duplicateConnection(id: string, name: string): Promise<SavedConnection> {
  const response = await connectionsClient.duplicateConnection({ id, name })
  return toSavedConnection(response.connection!)
}

export type SidebarSection = 'streams' | 'kv' | 'objects'

export interface SectionLayout {
  pinned: string[]
  order: string[]
}

export type SidebarLayout = Record<SidebarSection, SectionLayout>

function toSectionLayout(section: { pinned: string[]; order: string[] } | undefined): SectionLayout {
  return { pinned: section?.pinned ?? [], order: section?.order ?? [] }
}

function toSidebarLayout(
  layout: { streams?: SectionLayout; kv?: SectionLayout; objects?: SectionLayout } | undefined,
): SidebarLayout {
  return {
    streams: toSectionLayout(layout?.streams),
    kv: toSectionLayout(layout?.kv),
    objects: toSectionLayout(layout?.objects),
  }
}

export async function getSidebarLayout(connectionId: string, signal?: AbortSignal): Promise<SidebarLayout> {
  const response = await connectionsClient.getSidebarLayout({ connectionId }, { signal })
  return toSidebarLayout(response.layout)
}

/** One change to a list of the sidebar. The server applies it to the saved layout, so changes of other tabs stay. */
export type SidebarChange =
  | { pin: string }
  | { unpin: string }
  /** Puts `name` below `after`, or on top without one. `shown` lists the group as the user saw it. */
  | { move: { name: string; after?: string; shown: string[] } }
  | { resetOrder: true }

const PROTO_SECTIONS: Record<SidebarSection, ProtoSidebarSection> = {
  streams: ProtoSidebarSection.STREAMS,
  kv: ProtoSidebarSection.KV,
  objects: ProtoSidebarSection.OBJECTS,
}

function toProtoChange(change: SidebarChange): MessageInitShape<typeof UpdateSidebarLayoutRequestSchema>['change'] {
  if ('pin' in change) return { case: 'pin', value: change.pin }
  if ('unpin' in change) return { case: 'unpin', value: change.unpin }
  if ('move' in change) return { case: 'move', value: change.move }
  return { case: 'resetOrder', value: true }
}

export async function updateSidebarLayout(
  connectionId: string,
  section: SidebarSection,
  change: SidebarChange,
): Promise<SidebarLayout> {
  const response = await connectionsClient.updateSidebarLayout({
    connectionId,
    section: PROTO_SECTIONS[section],
    change: toProtoChange(change),
  })
  return toSidebarLayout(response.layout)
}

export interface CliContextFile {
  name: string
  content: Uint8Array
}

export interface CliContextSummary {
  name: string
  selected: boolean
  exists: boolean
  importable: boolean
  description?: string
  urls: string[]
  authMethod: AuthMethod
  tls: boolean
  jetstreamDomain?: string
  jetstreamApiPrefix?: string
  inboxPrefix?: string
  warnings: string[]
}

export interface CliContexts {
  directory: string
  contexts: CliContextSummary[]
}

export interface CliContextImport {
  created: SavedConnection[]
  skipped: { name: string; reason: string }[]
}

export async function listCliContexts(files: CliContextFile[] = []): Promise<CliContexts> {
  const response = await connectionsClient.listCliContexts({ files })
  return {
    directory: response.directory,
    contexts: response.contexts.map((c) => ({
      name: c.name,
      selected: c.selected,
      exists: c.exists,
      importable: c.importable,
      description: c.description,
      urls: c.urls,
      authMethod: PROTO_TO_DOMAIN_AUTH_METHOD[c.authMethod] ?? 'none',
      tls: c.tls,
      jetstreamDomain: c.jetstreamDomain,
      jetstreamApiPrefix: c.jetstreamApiPrefix,
      inboxPrefix: c.inboxPrefix,
      warnings: c.warnings,
    })),
  }
}

export async function importCliContexts(names: string[], files: CliContextFile[] = []): Promise<CliContextImport> {
  const response = await connectionsClient.importCliContexts({ names, files })
  return {
    created: response.connections.map(toSavedConnection),
    skipped: response.skipped.map((s) => ({ name: s.name, reason: s.reason })),
  }
}

export type ConnectionCheckStep = 'dns' | 'tcp' | 'protocol' | 'tls' | 'auth' | 'jetstream'
export type ConnectionCheckStatus = 'ok' | 'warning' | 'failed' | 'skipped'

export interface ConnectionCheck {
  step: ConnectionCheckStep
  status: ConnectionCheckStatus
  detail: string
  hint: string
  durationMs: number
}

const CHECK_STEPS: Partial<Record<ProtoCheckStep, ConnectionCheckStep>> = {
  [ProtoCheckStep.DNS]: 'dns',
  [ProtoCheckStep.TCP]: 'tcp',
  [ProtoCheckStep.PROTOCOL]: 'protocol',
  [ProtoCheckStep.TLS]: 'tls',
  [ProtoCheckStep.AUTH]: 'auth',
  [ProtoCheckStep.JETSTREAM]: 'jetstream',
}

const CHECK_STATUSES: Partial<Record<ProtoCheckStatus, ConnectionCheckStatus>> = {
  [ProtoCheckStatus.OK]: 'ok',
  [ProtoCheckStatus.WARNING]: 'warning',
  [ProtoCheckStatus.FAILED]: 'failed',
  [ProtoCheckStatus.SKIPPED]: 'skipped',
}

export function connectionChecks(resp: TestConnectionResponse): ConnectionCheck[] {
  return resp.checks.flatMap((c) => {
    const step = CHECK_STEPS[c.step]
    if (!step) return []
    return [{ step, status: CHECK_STATUSES[c.status] ?? 'skipped', detail: c.detail, hint: c.hint, durationMs: Number(c.durationMs) }]
  })
}
