import type { AccessCheck } from '@/shared/domain/access'
import type { ConsumerInfo, StreamInfo } from '../types/nats'
import { toAccessCheck } from './access'
import { statsClient } from './grpc/clients'
import { toConsumerInfo, toStreamInfo } from './streams'

export interface ConnectionHealth {
  url: string
  status: 'connected' | 'not_responding' | 'reconnecting' | 'disconnected'
  rtt?: string
  server_version?: string
}

const HEALTH_TIMEOUT_MS = 8_000

export interface ServerInfoResponse {
  server_id: string
  server_name: string
  version: string
  host: string
  port: number
  cluster_name: string
  max_payload: number
  connected_url: string
  jetstream: boolean
  /** Why it is unknown whether JetStream is enabled; `jetstream` is false then. */
  jetstream_error?: string
  auth_required: boolean
  tls_required: boolean
  connect_urls: string[]
  client_stats?: {
    in_msgs: number
    out_msgs: number
    in_bytes: number
    out_bytes: number
    reconnects: number
  }
  js_account?: {
    memory: number
    storage: number
    streams: number
    consumers: number
    memory_limit: number
    storage_limit: number
    stream_limit: number
    consumer_limit: number
    api_total: number
    api_errors: number
    domain: string
  }
  capabilities?: {
    api_level: number
    consumer_pause: boolean
    message_ttl: boolean
    atomic_publish: boolean
    priority_groups: boolean
    msg_counters: boolean
    msg_schedules: boolean
    priority_prioritized: boolean
    async_persist: boolean
    consumer_reset: boolean
    cron_schedules: boolean
    batch_publish: boolean
  }
}

export async function getServerInfo(
  connectionId: string,
  signal?: AbortSignal,
): Promise<ServerInfoResponse> {
  const response = await statsClient.getServerInfo({ connectionId }, { signal })
  const info = response.serverInfo!
  return {
    server_id: info.serverId,
    server_name: info.serverName,
    version: info.version,
    host: info.host,
    port: info.port,
    cluster_name: info.clusterName,
    max_payload: Number(info.maxPayload),
    connected_url: info.connectedUrl,
    jetstream: info.jetstream,
    jetstream_error: info.jetstreamError || undefined,
    auth_required: info.authRequired,
    tls_required: info.tlsRequired,
    connect_urls: info.connectUrls,
    client_stats: info.clientStats
      ? {
          in_msgs: Number(info.clientStats.inMsgs),
          out_msgs: Number(info.clientStats.outMsgs),
          in_bytes: Number(info.clientStats.inBytes),
          out_bytes: Number(info.clientStats.outBytes),
          reconnects: Number(info.clientStats.reconnects),
        }
      : undefined,
    js_account: info.jsAccount
      ? {
          memory: Number(info.jsAccount.memory),
          storage: Number(info.jsAccount.storage),
          streams: Number(info.jsAccount.streams),
          consumers: Number(info.jsAccount.consumers),
          memory_limit: Number(info.jsAccount.memoryLimit),
          storage_limit: Number(info.jsAccount.storageLimit),
          stream_limit: Number(info.jsAccount.streamLimit),
          consumer_limit: Number(info.jsAccount.consumerLimit),
          api_total: Number(info.jsAccount.apiTotal),
          api_errors: Number(info.jsAccount.apiErrors),
          domain: info.jsAccount.domain,
        }
      : undefined,
    capabilities: info.capabilities
      ? {
          api_level: info.capabilities.apiLevel,
          consumer_pause: info.capabilities.consumerPause,
          message_ttl: info.capabilities.messageTtl,
          atomic_publish: info.capabilities.atomicPublish,
          priority_groups: info.capabilities.priorityGroups,
          msg_counters: info.capabilities.msgCounters,
          msg_schedules: info.capabilities.msgSchedules,
          priority_prioritized: info.capabilities.priorityPrioritized,
          async_persist: info.capabilities.asyncPersist,
          consumer_reset: info.capabilities.consumerReset,
          cron_schedules: info.capabilities.cronSchedules,
          batch_publish: info.capabilities.batchPublish,
        }
      : undefined,
  }
}

export async function getHealth(
  connectionId: string,
  signal?: AbortSignal,
): Promise<ConnectionHealth> {
  // Natscope itself waits three seconds for NATS; silence for longer means that natscope hangs.
  const { health } = await statsClient.getHealth({ connectionId }, { signal, timeoutMs: HEALTH_TIMEOUT_MS })
  if (!health) return { url: '', status: 'disconnected' }
  return {
    url: health.url,
    status: health.status as ConnectionHealth['status'],
    rtt: health.rtt || undefined,
    server_version: health.serverVersion || undefined,
  }
}

export interface UnreadableStream {
  stream: string
  access?: AccessCheck
  error?: string
}

export interface ConsumersOverview {
  consumers: ConsumerInfo[]
  streams: StreamInfo[]
  unreadable: UnreadableStream[]
}

export async function getConsumersOverview(connectionId: string, signal?: AbortSignal): Promise<ConsumersOverview> {
  const response = await statsClient.getAllConsumers({ connectionId }, { signal })
  return {
    consumers: response.consumers.map(toConsumerInfo),
    streams: response.streams.map(toStreamInfo),
    unreadable: response.unreadableStreams.map((u) => ({
      stream: u.stream,
      access: toAccessCheck(u.access),
      error: u.error || undefined,
    })),
  }
}
