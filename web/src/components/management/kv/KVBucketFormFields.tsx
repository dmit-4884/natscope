import { useState } from 'react'
import { DurationField, Input, Int64Field, NumberField, ImmutableField, Dropdown } from '@/components/ui'
import type { KVBucketConfig } from '@/types/management'
import { INT64_MAX } from '@/utils/numbers'
import { SectionPanel } from '@/components/common/forms/SectionPanel'
import { PlacementEditor } from '@/components/common/forms/editors/PlacementEditor'
import { RePublishEditor } from '@/components/common/forms/editors/RePublishEditor'
import { StreamSourceEditor } from '@/components/common/forms/editors/StreamSourceEditor'
import { StreamSourcesArrayEditor } from '@/components/common/forms/editors/StreamSourcesArrayEditor'
import { KeyValueInput } from '@/components/common/forms/inputs/KeyValueInput'
import { KV_HISTORY_MIN, KV_HISTORY_MAX } from './kvHistory'
import { KV_MARKER_TTL_MIN_NS, kvMarkerTtlError } from './kvMarkerTtl'

interface KVBucketFormFieldsProps {
  value: KVBucketConfig
  onChange: (value: KVBucketConfig) => void
  isEditMode: boolean
  keyTtlLocked?: boolean
  keyTtlUnsupportedReason?: string
}

export function KVBucketFormFields({
  value,
  onChange,
  isEditMode,
  keyTtlLocked = false,
  keyTtlUnsupportedReason,
}: KVBucketFormFieldsProps) {
  const markerError = kvMarkerTtlError(value.limit_marker_ttl, keyTtlLocked)
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    basic: true,
    limits: isEditMode,
    storage: isEditMode,
    placement: false,
    mirror: false,
    sources: false,
    republish: false,
    metadata: false,
  })

  const toggleSection = (section: string) => {
    setOpenSections((prev) => ({ ...prev, [section]: !prev[section] }))
  }

  const updateField = <K extends keyof KVBucketConfig>(
    field: K,
    fieldValue: KVBucketConfig[K]
  ) => {
    onChange({ ...value, [field]: fieldValue })
  }

  return (
    <div className="space-y-4">
      {/* Basic Section */}
      <SectionPanel label="Basic Configuration" isOpen={openSections.basic} onToggle={() => toggleSection('basic')}>
        <div className="space-y-4">
          {/* Bucket Name */}
          <ImmutableField label="Bucket Name" isImmutable={isEditMode} helpText="Unique identifier for the KV bucket">
            <Input
              value={value.bucket || ''}
              onChange={(e) => updateField('bucket', e.target.value)}
              placeholder="my-kv-bucket"
              disabled={isEditMode}
            />
          </ImmutableField>

          {/* Description */}
          <div>
            <label htmlFor="kv-description" className="block text-sm font-medium text-gray-700 mb-1">Description</label>
            <Input
              id="kv-description"
              value={value.description || ''}
              onChange={(e) => updateField('description', e.target.value)}
              placeholder="Optional description"
            />
          </div>

          {/* History */}
          <div>
            <label htmlFor="kv-history" className="block text-sm font-medium text-gray-700 mb-1">History (revisions per key)</label>
            <NumberField
              id="kv-history"
              min={KV_HISTORY_MIN}
              max={KV_HISTORY_MAX}
              value={value.history ?? 1}
              fallback={1}
              onChange={(n) => updateField('history', n)}
            />
            <p className="text-xs text-content-tertiary mt-1">
              Number of historical values to keep per key ({KV_HISTORY_MIN}-{KV_HISTORY_MAX})
            </p>
          </div>
        </div>
      </SectionPanel>

      {/* Limits Section */}
      <SectionPanel label="Limits" isOpen={openSections.limits} onToggle={() => toggleSection('limits')}>
        <div className="grid grid-cols-2 gap-4">
          {/* Max Value Size */}
          <div>
            <label htmlFor="kv-max-value-size" className="block text-sm font-medium text-gray-700 mb-1">Max Value Size</label>
            <NumberField
              id="kv-max-value-size"
              value={value.max_value_size ?? -1}
              fallback={-1}
              onChange={(n) => updateField('max_value_size', n)}
            />
            <p className="text-xs text-content-tertiary mt-1">-1 for unlimited</p>
          </div>

          {/* Max Bytes */}
          <div>
            <label htmlFor="kv-max-bytes" className="block text-sm font-medium text-gray-700 mb-1">Max Bytes</label>
            <Int64Field
              id="kv-max-bytes"
              min={-1}
              max={INT64_MAX}
              value={value.max_bytes ?? -1}
              fallback={-1}
              onChange={(n) => updateField('max_bytes', n)}
            />
            <p className="text-xs text-content-tertiary mt-1">-1 for unlimited</p>
          </div>

          {/* TTL */}
          <div>
            <label htmlFor="kv-ttl" className="block text-sm font-medium text-gray-700 mb-1">TTL</label>
            <DurationField id="kv-ttl" value={value.ttl ?? 0} onChange={(ns) => updateField('ttl', ns)} />
            <p className="text-xs text-content-tertiary mt-1">Like 7d, 12h or 30m. 0 for no expiry</p>
          </div>

          <div>
            <label htmlFor="kv-limit-marker-ttl" className="block text-sm font-medium text-gray-700 mb-1">Key TTL marker</label>
            <DurationField
              id="kv-limit-marker-ttl"
              value={value.limit_marker_ttl ?? 0}
              min={KV_MARKER_TTL_MIN_NS}
              onChange={(ns) => updateField('limit_marker_ttl', ns || undefined)}
              disabled={!!keyTtlUnsupportedReason && !value.limit_marker_ttl}
              errorMessage={markerError}
            />
            <p className="text-xs text-content-tertiary mt-1">
              {keyTtlUnsupportedReason && !value.limit_marker_ttl
                ? keyTtlUnsupportedReason
                : 'Lets single keys carry a TTL and keeps a marker this long after one expires (like 30s or 1h, at least 1s; 0 = off). Requires NATS 2.11+.'}
              {keyTtlLocked && " Can't be turned off once on."}
            </p>
          </div>
        </div>
      </SectionPanel>

      {/* Storage Section */}
      <SectionPanel label="Storage Options" isOpen={openSections.storage} onToggle={() => toggleSection('storage')}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            {/* Storage */}
            <ImmutableField label="Storage Type" isImmutable={isEditMode}>
              <Dropdown
                value={value.storage || 'file'}
                onChange={(v) => updateField('storage', v as 'file' | 'memory')}
                disabled={isEditMode}
                options={[
                  { value: 'file', label: 'File' },
                  { value: 'memory', label: 'Memory' },
                ]}
              />
            </ImmutableField>

            {/* Replicas */}
            <ImmutableField label="Replicas" isImmutable={false}>
              <NumberField
                min={1}
                max={5}
                value={value.num_replicas ?? 1}
                fallback={1}
                onChange={(n) => updateField('num_replicas', n)}
              />
            </ImmutableField>
          </div>

          {/* Compression */}
          <ImmutableField label="Compression" isImmutable={false}>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={value.compression ?? false}
                onChange={(e) => updateField('compression', e.target.checked)}
                className="rounded border-border-strong disabled:cursor-not-allowed"
              />
              <span className="text-sm text-gray-700">Enabled</span>
            </label>
          </ImmutableField>
        </div>
      </SectionPanel>

      {!isEditMode && (
        <>
          {/* Placement Section */}
          <SectionPanel label="Placement" isOpen={openSections.placement} onToggle={() => toggleSection('placement')}>
            <p className="text-xs text-content-tertiary mb-3">Pin the bucket to a specific cluster or set of server tags.</p>
            <PlacementEditor value={value.placement} onChange={(next) => updateField('placement', next)} />
          </SectionPanel>

          {/* Mirror Section (NATS 2.11+) */}
          <SectionPanel label="Mirror" isOpen={openSections.mirror} onToggle={() => toggleSection('mirror')}>
            <p className="text-xs text-content-tertiary mb-3">
              Mirror exactly one upstream KV bucket. Requires NATS 2.11+. Immutable after creation.
            </p>
            <StreamSourceEditor
              value={value.mirror}
              onChange={(next) => updateField('mirror', next)}
              hideRemove
            />
          </SectionPanel>

          {/* Sources Section (NATS 2.11+) */}
          <SectionPanel label="Sources" isOpen={openSections.sources} onToggle={() => toggleSection('sources')}>
            <p className="text-xs text-content-tertiary mb-3">
              Aggregate from one or more upstream KV buckets. Requires NATS 2.11+.
            </p>
            <StreamSourcesArrayEditor
              value={value.sources}
              onChange={(next) => updateField('sources', next)}
            />
          </SectionPanel>

          {/* Republish Section */}
          <SectionPanel label="Republish" isOpen={openSections.republish} onToggle={() => toggleSection('republish')}>
            <p className="text-xs text-content-tertiary mb-3">Re-publish bucket operations to a different subject.</p>
            <RePublishEditor value={value.republish} onChange={(next) => updateField('republish', next)} />
          </SectionPanel>
        </>
      )}

      {/* Metadata Section */}
      <SectionPanel label="Metadata" isOpen={openSections.metadata} onToggle={() => toggleSection('metadata')}>
        <p className="text-xs text-content-tertiary mb-3">User-defined key/value labels attached to the bucket.</p>
        <KeyValueInput
          value={value.metadata}
          onChange={(next) => updateField('metadata', next)}
          keyPlaceholder="env"
          valuePlaceholder="production"
        />
      </SectionPanel>
    </div>
  )
}
