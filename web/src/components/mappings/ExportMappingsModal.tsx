import { useState } from 'react'
import type { MappingItem } from '@/api/mappings'
import { Alert, Button, Dropdown, Modal } from '@/components/ui'
import { useMappingItems } from '@/contexts/mappings'
import { useProtoSources } from '@/contexts/proto'
import { copyText } from '@/utils/clipboard'
import { datedFileName, downloadBlob } from '@/utils/download'
import { plural } from '@/utils/plural'
import { mappingsToJson } from './mappingFile'

const NO_ITEMS: MappingItem[] = []

export function ExportMappingsModal({ onClose }: { onClose: () => void }) {
  const { data: sources = [] } = useProtoSources()
  const { data: items = NO_ITEMS } = useMappingItems()
  const [sourceId, setSourceId] = useState('')
  const of = (id: string) => (id ? items.filter((m) => m.sourceId === id) : items)
  const selected = of(sourceId)
  const pinned = selected.filter((m) => m.pinnedFingerprint).length

  const download = () => {
    downloadBlob(mappingsToJson(selected), datedFileName('subject-mappings', 'json'))
    onClose()
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Export mappings"
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="secondary"
            onClick={() => void copyText(mappingsToJson(selected), `${plural(selected.length, 'mapping')} copied to clipboard`)}
            disabled={selected.length === 0}
          >
            Copy to clipboard
          </Button>
          <Button onClick={download} disabled={selected.length === 0}>
            Download
          </Button>
        </>
      }
    >
      <div className="p-6 space-y-4">
        <div>
          <label htmlFor="export-mappings-source" className="block text-sm font-medium text-gray-700 mb-1">
            Source
          </label>
          <Dropdown
            id="export-mappings-source"
            options={[
              { value: '', label: `All sources (${items.length})` },
              ...sources.map((s) => ({ value: s.id, label: `${s.name} (${of(s.id).length})` })),
            ]}
            value={sourceId}
            onChange={setSourceId}
          />
          <p className="mt-1 text-xs text-content-tertiary">
            {selected.length > 0 ? `${plural(selected.length, 'mapping')} will be exported.` : 'No mapping uses this source.'}
          </p>
        </div>
        <p className="text-xs text-content-tertiary">The file does not name the sources. Whoever imports it picks them.</p>
        {pinned > 0 && (
          <Alert variant="warning">
            {plural(pinned, 'mapping')} {pinned === 1 ? 'is' : 'are'} pinned to a schema version. The file names the version but does
            not hold it, so the pin works only where the source has that version. An export of the workspace carries the
            schemas along.
          </Alert>
        )}
      </div>
    </Modal>
  )
}
