import { ValueObject } from './ValueObject'

export type FetchMethod = 'direct' | 'consumer'
export type FetchDirection = 'backward' | 'forward'
export type ExportFormat = 'json' | 'ndjson' | 'csv'

// Removed (not user-tunable): maxSearchRange / fetchConcurrency — never read
// by backend; concurrency now from runtime.NumCPU().
export interface MessageFetchPolicyProps {
  fetchMethod: FetchMethod
  defaultPageSize: number
  defaultDirection: FetchDirection
  // Per-message payload cap (BYTES) for list/live previews. 0 = unlimited;
  // detail panel always loads full payload. Default 4096 (4 KB).
  maxPayloadBytesInList: number
  /** Format pre-selected in the message export dialog. Default 'json'. */
  defaultExportFormat: ExportFormat
  // Hard cap on messages fetched by a full-range export. Default 50000.
  exportRangeLimit: number
  /** Decode unmapped binary payloads as the message type that fits them best. Default true. */
  detectTypes: boolean
}

// Loose input DTO for the adapter — proto-shape may be missing fields.
export interface MessageFetchPolicyInput {
  fetchMethod?: string
  defaultPageSize?: number
  defaultDirection?: string
  maxPayloadBytesInList?: number
  defaultExportFormat?: string
  exportRangeLimit?: number
  detectTypes?: boolean
}

const VALID_METHODS: readonly FetchMethod[] = ['direct', 'consumer']
const VALID_DIRECTIONS: readonly FetchDirection[] = ['backward', 'forward']
const VALID_EXPORT_FORMATS: readonly ExportFormat[] = ['json', 'ndjson', 'csv']

/** Default ceiling for a full-range export. Mirrors the server-side default. */
const DEFAULT_EXPORT_RANGE_LIMIT = 50000

/** Preview cap the server applies while the setting is unset. */
const DEFAULT_MAX_PAYLOAD_BYTES_IN_LIST = 4 * 1024

export const MESSAGE_FETCH_POLICY_DEFAULTS: MessageFetchPolicyProps = Object.freeze({
  fetchMethod: 'consumer',
  defaultPageSize: 50,
  defaultDirection: 'backward',
  maxPayloadBytesInList: DEFAULT_MAX_PAYLOAD_BYTES_IN_LIST,
  defaultExportFormat: 'json',
  exportRangeLimit: DEFAULT_EXPORT_RANGE_LIMIT,
  detectTypes: true,
})

export class MessageFetchPolicy extends ValueObject<MessageFetchPolicyProps> {
  static readonly DEFAULTS = MESSAGE_FETCH_POLICY_DEFAULTS

  private constructor(props: MessageFetchPolicyProps) {
    super(props)
  }

  get fetchMethod(): FetchMethod {
    return this.props.fetchMethod
  }
  get defaultPageSize(): number {
    return this.props.defaultPageSize
  }
  get defaultDirection(): FetchDirection {
    return this.props.defaultDirection
  }
  get maxPayloadBytesInList(): number {
    return this.props.maxPayloadBytesInList
  }
  get defaultExportFormat(): ExportFormat {
    return this.props.defaultExportFormat
  }
  get exportRangeLimit(): number {
    return this.props.exportRangeLimit
  }
  get detectTypes(): boolean {
    return this.props.detectTypes
  }

  toObject(): MessageFetchPolicyProps {
    return { ...this.props }
  }

  /** Returns the VO with defaults. */
  static default(): MessageFetchPolicy {
    return new MessageFetchPolicy({ ...MESSAGE_FETCH_POLICY_DEFAULTS })
  }

  /** Proto-shaped partial -> policy; coerces unknowns to defaults. */
  static fromPartial(input?: MessageFetchPolicyInput | null): MessageFetchPolicy {
    if (!input) return MessageFetchPolicy.default()
    const method = (input.fetchMethod ?? MESSAGE_FETCH_POLICY_DEFAULTS.fetchMethod) as FetchMethod
    const direction = (input.defaultDirection ?? MESSAGE_FETCH_POLICY_DEFAULTS.defaultDirection) as FetchDirection
    const exportFormat = (input.defaultExportFormat ?? MESSAGE_FETCH_POLICY_DEFAULTS.defaultExportFormat) as ExportFormat
    return new MessageFetchPolicy({
      fetchMethod: VALID_METHODS.includes(method) ? method : MESSAGE_FETCH_POLICY_DEFAULTS.fetchMethod,
      defaultPageSize: input.defaultPageSize ?? MESSAGE_FETCH_POLICY_DEFAULTS.defaultPageSize,
      defaultDirection: VALID_DIRECTIONS.includes(direction) ? direction : MESSAGE_FETCH_POLICY_DEFAULTS.defaultDirection,
      maxPayloadBytesInList:
        input.maxPayloadBytesInList ?? MESSAGE_FETCH_POLICY_DEFAULTS.maxPayloadBytesInList,
      defaultExportFormat: VALID_EXPORT_FORMATS.includes(exportFormat)
        ? exportFormat
        : MESSAGE_FETCH_POLICY_DEFAULTS.defaultExportFormat,
      exportRangeLimit: input.exportRangeLimit ?? MESSAGE_FETCH_POLICY_DEFAULTS.exportRangeLimit,
      detectTypes: input.detectTypes ?? MESSAGE_FETCH_POLICY_DEFAULTS.detectTypes,
    })
  }
}
