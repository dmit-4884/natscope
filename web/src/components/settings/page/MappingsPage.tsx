import { useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import type { ConnectionOutletContext } from '@/components/common/ConnectedLayout'
import { ExportMappingsModal } from '@/components/mappings/ExportMappingsModal'
import { ImportMappingsModal } from '@/components/mappings/ImportMappingsModal'
import { mappingsToJson } from '@/components/mappings/mappingFile'
import { MappingsList } from '@/components/mappings/MappingsList'
import { Button } from '@/components/ui'
import { useMappingItems } from '@/contexts/mappings'
import { copyText } from '@/utils/clipboard'
import { plural } from '@/utils/plural'
import { SettingsPage } from './SettingsPage'

export default function MappingsPage() {
  const connectionId = useOutletContext<ConnectionOutletContext | undefined>()?.connectionId || null
  const [dialog, setDialog] = useState<'import' | 'export' | null>(null)
  const { data: mappings } = useMappingItems()
  const isEmpty = !mappings || mappings.length === 0
  const close = () => setDialog(null)

  return (
    <SettingsPage
      title="Mappings"
      description="Bind NATS subject patterns to proto message types"
      meta={mappings ? `${plural(mappings.length, 'mapping')} configured` : null}
      actions={
        <>
          <Button variant="secondary" onClick={() => setDialog('import')}>
            Import
          </Button>
          <Button variant="secondary" onClick={() => setDialog('export')} disabled={isEmpty}>
            Export
          </Button>
          <Button
            variant="secondary"
            onClick={() => mappings && void copyText(mappingsToJson(mappings), `${plural(mappings.length, 'mapping')} copied to clipboard`)}
            disabled={isEmpty}
          >
            Copy
          </Button>
        </>
      }
    >
      <MappingsList connectionId={connectionId} />
      {dialog === 'import' && <ImportMappingsModal onClose={close} />}
      {dialog === 'export' && <ExportMappingsModal onClose={close} />}
    </SettingsPage>
  )
}
