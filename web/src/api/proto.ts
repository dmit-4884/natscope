import { SchemaTypeKind as PbKind } from '../gen/types/proto/schema_type_pb'
import { ConflictKind as PbConflictKind, ConflictSeverity as PbSeverity } from '../gen/types/proto/schema_conflict_pb'
import type {
  SchemaType as PbType,
  SchemaField as PbField,
  SchemaMessage as PbMessage,
  SchemaEnum as PbEnum,
  SchemaService as PbService,
} from '../gen/types/proto/schema_type_pb'
import { registryClient } from './grpc/clients'

export type SchemaTypeKind = 'message' | 'enum' | 'service'

export interface SchemaType {
  id: string
  fullName: string
  kind: SchemaTypeKind
  file: string
  packageName: string
  comment: string
  memberCount: number
  dependency: boolean
  sourceId: string
  sourceRevision: string
}

export interface SchemaField {
  name: string
  jsonName: string
  number: number
  kind: string
  typeName: string
  repeated: boolean
  mapKey: string
  optional: boolean
  required: boolean
  oneof: string
  deprecated: boolean
  comment: string
}

export interface SchemaMessage {
  fullName: string
  file: string
  comment: string
  deprecated: boolean
  fields: SchemaField[]
}

export interface SchemaEnumValue {
  name: string
  number: number
  comment: string
  deprecated: boolean
}

export interface SchemaEnum {
  fullName: string
  file: string
  comment: string
  deprecated: boolean
  values: SchemaEnumValue[]
}

export interface SchemaMethod {
  name: string
  inputType: string
  outputType: string
  clientStreaming: boolean
  serverStreaming: boolean
  comment: string
  deprecated: boolean
}

export interface SchemaService {
  fullName: string
  file: string
  comment: string
  deprecated: boolean
  methods: SchemaMethod[]
}

export interface TypeDescription {
  messages: SchemaMessage[]
  enums: SchemaEnum[]
  services: SchemaService[]
}

export interface ProtoExampleResponse {
  message_type: string
  example: Record<string, unknown>
}

const KIND_NAMES: Record<PbKind, SchemaTypeKind> = {
  [PbKind.UNSPECIFIED]: 'message',
  [PbKind.MESSAGE]: 'message',
  [PbKind.ENUM]: 'enum',
  [PbKind.SERVICE]: 'service',
}

export function schemaTypeId(sourceId: string, fullName: string): string {
  return `${sourceId}|${fullName}`
}

function toType(t: PbType): SchemaType {
  return {
    id: schemaTypeId(t.sourceId, t.fullName),
    fullName: t.fullName,
    kind: KIND_NAMES[t.kind],
    file: t.file,
    packageName: t.package,
    comment: t.comment,
    memberCount: t.memberCount,
    dependency: t.dependency,
    sourceId: t.sourceId,
    sourceRevision: t.sourceRevision,
  }
}

function toField(f: PbField): SchemaField {
  return {
    name: f.name,
    jsonName: f.jsonName,
    number: f.number,
    kind: f.kind,
    typeName: f.typeName,
    repeated: f.repeated,
    mapKey: f.mapKey,
    optional: f.optional,
    required: f.required,
    oneof: f.oneof,
    deprecated: f.deprecated,
    comment: f.comment,
  }
}

function toMessage(m: PbMessage): SchemaMessage {
  return { fullName: m.fullName, file: m.file, comment: m.comment, deprecated: m.deprecated, fields: m.fields.map(toField) }
}

function toEnum(e: PbEnum): SchemaEnum {
  return {
    fullName: e.fullName,
    file: e.file,
    comment: e.comment,
    deprecated: e.deprecated,
    values: e.values.map((v) => ({ name: v.name, number: v.number, comment: v.comment, deprecated: v.deprecated })),
  }
}

function toService(s: PbService): SchemaService {
  return {
    fullName: s.fullName,
    file: s.file,
    comment: s.comment,
    deprecated: s.deprecated,
    methods: s.methods.map((m) => ({
      name: m.name,
      inputType: m.inputType,
      outputType: m.outputType,
      clientStreaming: m.clientStreaming,
      serverStreaming: m.serverStreaming,
      comment: m.comment,
      deprecated: m.deprecated,
    })),
  }
}

export async function listSchemaTypes(sourceId?: string): Promise<SchemaType[]> {
  const response = await registryClient.listTypes({ sourceId })
  return response.types.map(toType)
}

export interface TypeMatch {
  /** The `id` of the type. */
  id: string
  /** The field, value or method the text is in, with its comment; empty when the type itself has it. */
  member: string
}

export async function searchSchemaTypes(query: string): Promise<TypeMatch[]> {
  const response = await registryClient.searchTypes({ query })
  return response.matches.map((m) => ({ id: schemaTypeId(m.sourceId, m.fullName), member: m.member }))
}

export async function describeSchemaType(
  sourceId: string,
  fullName: string,
  includeReachable = false,
  fingerprint?: string,
): Promise<TypeDescription> {
  const response = await registryClient.describeType({
    sourceId,
    fullName,
    includeReachable,
    fingerprint: fingerprint || undefined,
  })
  return {
    messages: response.messages.map(toMessage),
    enums: response.enums.map(toEnum),
    services: response.services.map(toService),
  }
}

export async function getProtoMessageExample(
  sourceId: string,
  messageName: string,
  fingerprint?: string,
): Promise<ProtoExampleResponse> {
  if (!sourceId) {
    throw new Error('getProtoMessageExample: sourceId is required')
  }
  const response = await registryClient.generateExample({
    fullName: messageName,
    sourceId,
    fingerprint: fingerprint || undefined,
  })
  return {
    message_type: messageName,
    example: JSON.parse(response.json || '{}'),
  }
}

export type ConflictKind = 'file_content' | 'same_file' | 'same_shape' | 'different_shape'

export interface SchemaRef {
  sourceId: string
  revision: string
  file: string
}

/** A clash between two enabled proto sources. */
export interface SchemaConflict {
  kind: ConflictKind
  severity: 'info' | 'error'
  /** File path of a file conflict, fully-qualified type name otherwise. */
  symbol: string
  first: SchemaRef
  second: SchemaRef
}

export interface SchemaStatus {
  messageTypes: number
  conflicts: SchemaConflict[]
}

const CONFLICT_KINDS: Record<PbConflictKind, ConflictKind> = {
  [PbConflictKind.UNSPECIFIED]: 'different_shape',
  [PbConflictKind.FILE_CONTENT]: 'file_content',
  [PbConflictKind.SAME_SHAPE]: 'same_shape',
  [PbConflictKind.SAME_FILE]: 'same_file',
  [PbConflictKind.DIFFERENT_SHAPE]: 'different_shape',
}

const toRef = (r?: { sourceId: string; revision: string; file: string }): SchemaRef => ({
  sourceId: r?.sourceId ?? '',
  revision: r?.revision ?? '',
  file: r?.file ?? '',
})

export async function getSchemaStatus(): Promise<SchemaStatus> {
  const response = await registryClient.getSchemaStatus({})
  return {
    messageTypes: response.messageTypes,
    conflicts: response.conflicts.map((c) => ({
      kind: CONFLICT_KINDS[c.kind],
      severity: c.severity === PbSeverity.INFO ? 'info' : 'error',
      symbol: c.symbol,
      first: toRef(c.first),
      second: toRef(c.second),
    })),
  }
}
