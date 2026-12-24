import type { Framing, FramingKindName } from '@/api/framing'
import { NumberField, ParsedInput, Select } from '@/components/ui'
import { bytesToHex, hexToBytes } from '@/utils/hex'
import type { Parsed } from '@/utils/numbers'

const UINT32_MAX = 2 ** 32 - 1

const KIND_OPTIONS: { value: FramingKindName; label: string }[] = [
  { value: 'none', label: 'None: the payload is the protobuf message' },
  { value: 'grpc', label: 'gRPC frame: 5-byte header, gzip when flagged' },
  { value: 'confluent', label: 'Confluent Schema Registry: magic byte, schema id, message indexes' },
  { value: 'varint_delimited', label: 'Varint length-delimited' },
  { value: 'custom', label: 'Custom prefix and suffix bytes' },
]

interface Props {
  value: Framing
  onChange: (framing: Framing) => void
}

interface HexFieldProps {
  id: string
  value: Uint8Array
  placeholder: string
  onChange: (value: Uint8Array) => void
}

function parseHex(text: string): Parsed<Uint8Array> {
  const value = hexToBytes(text)
  return value ? { value } : { error: 'Use pairs of hex digits.' }
}

function HexField(props: HexFieldProps) {
  return <ParsedInput {...props} size="sm" mono parse={parseHex} format={bytesToHex} />
}

export function FramingFields({ value, onChange }: Props) {
  return (
    <div className="space-y-2">
      <label htmlFor="mapping-framing" className="block text-xs font-medium text-gray-700 -mb-1">
        Framing
      </label>
      <Select
        id="mapping-framing"
        value={value.kind}
        onChange={(e) => onChange({ ...value, kind: e.target.value as FramingKindName })}
        options={KIND_OPTIONS}
      />
      {value.kind === 'confluent' && (
        <div>
          <label htmlFor="framing-schema-id" className="block text-xs text-content-secondary mb-1">
            Schema id written when publishing
          </label>
          <NumberField
            id="framing-schema-id"
            size="sm"
            min={0}
            max={UINT32_MAX}
            value={value.schemaId}
            onChange={(schemaId) => onChange({ ...value, schemaId })}
          />
        </div>
      )}
      {value.kind === 'custom' && (
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="framing-prefix" className="block text-xs text-content-secondary mb-1">
              Prefix (hex)
            </label>
            <HexField
              id="framing-prefix"
              value={value.prefix}
              placeholder="cafe"
              onChange={(prefix) => onChange({ ...value, prefix })}
            />
          </div>
          <div>
            <label htmlFor="framing-suffix" className="block text-xs text-content-secondary mb-1">
              Suffix (hex)
            </label>
            <HexField
              id="framing-suffix"
              value={value.suffix}
              placeholder="0d0a"
              onChange={(suffix) => onChange({ ...value, suffix })}
            />
          </div>
        </div>
      )}
      <p className="text-xs text-content-tertiary">
        Natscope strips the framing before decoding and adds it when publishing to this pattern.
      </p>
    </div>
  )
}
