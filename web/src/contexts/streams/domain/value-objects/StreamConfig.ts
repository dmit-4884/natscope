import { ValueObject } from '@/shared'
import type { StreamConfig as ApiStreamConfig } from '@/types/nats'

/** Retention policy. */
export type RetentionPolicy = 'limits' | 'interest' | 'workqueue'

/** Storage type. */
export type StorageType = 'file' | 'memory'

/** Discard policy. */
type DiscardPolicy = 'old' | 'new'

interface StreamConfigProps {
  retention: RetentionPolicy
  maxMessages: number
  maxBytes: number
  maxAge: number // in nanoseconds
  maxConsumers: number
  maxMsgsPerSubject: number
  maxMsgSize: number
  storage: StorageType
  discard: DiscardPolicy
  numReplicas: number
  duplicateWindow: number
  sealed: boolean
  denyDelete: boolean
  denyPurge: boolean
}

/** Stream config with its defaults filled in. */
export class StreamConfig extends ValueObject<StreamConfigProps> {
  static fromApi(config: ApiStreamConfig): StreamConfig {
    return new StreamConfig({
      retention: config.retention ?? 'limits',
      maxMessages: Number(config.max_msgs ?? -1),
      maxBytes: Number(config.max_bytes ?? -1),
      maxAge: config.max_age ?? 0,
      maxConsumers: config.max_consumers ?? -1,
      maxMsgsPerSubject: Number(config.max_msgs_per_subject ?? -1),
      maxMsgSize: config.max_msg_size ?? -1,
      storage: config.storage ?? 'file',
      discard: config.discard ?? 'old',
      numReplicas: config.num_replicas ?? 1,
      duplicateWindow: config.duplicate_window ?? 0,
      sealed: config.sealed ?? false,
      denyDelete: config.deny_delete ?? false,
      denyPurge: config.deny_purge ?? false,
    })
  }

  get retention(): RetentionPolicy {
    return this.props.retention
  }

  get maxMessages(): number {
    return this.props.maxMessages
  }

  get maxBytes(): number {
    return this.props.maxBytes
  }

  get maxAge(): number {
    return this.props.maxAge
  }

  get storage(): StorageType {
    return this.props.storage
  }

  get numReplicas(): number {
    return this.props.numReplicas
  }

  get isSealed(): boolean {
    return this.props.sealed
  }
}
