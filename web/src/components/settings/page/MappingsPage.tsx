import { useMemo, useState } from 'react'
import { useOutletContext, useSearchParams } from 'react-router-dom'
import { getErrorMessage } from '@/api/errors'
import { Button } from '@/components/ui'
import { useMappingItems } from '@/contexts/mappings'
import { ConnectionsMappingsTab } from '@/components/connections/manager/ConnectionsMappingsTab'
import { ImportMappingsModal } from '@/components/mappings/ImportMappingsModal'
import { ExportMappingsModal } from '@/components/mappings/ExportMappingsModal'
import { useMappingImportExport } from '@/components/mappings/useMappingImportExport'
import { plural } from '@/utils/plural'
import { toast } from '@/utils/toast'
import type { ConnectionOutletContext } from '@/components/common/ConnectedLayout'
import { SettingsPage } from './SettingsPage'

export default function MappingsPage() {
  const ctx = useOutletContext<ConnectionOutletContext | undefined>()
  const connectionId = ctx?.connectionId || null

  const [searchParams] = useSearchParams()
  const subject = searchParams.get('subject')
  const messageType = searchParams.get('type') ?? ''
  const sourceId = searchParams.get('source') ?? ''
  const initial = useMemo(() => (subject ? { subject, messageType, sourceId } : null), [subject, messageType, sourceId])

  const [showImportModal, setShowImportModal] = useState(false)
  const [showExportModal, setShowExportModal] = useState(false)
  const { data: mappings } = useMappingItems()

  const {
    importError,
    setImportError,
    exportToFile,
    exportToClipboard,
    parseText,
    parseFile,
    commit,
    isCommitting,
  } = useMappingImportExport({ onImportSuccess: () => setShowImportModal(false) })

  const copyAll = async () => {
    try {
      await exportToClipboard()
      toast.success('Mappings copied to clipboard')
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  return (
    <SettingsPage
      title="Mappings"
      description="Bind NATS subject patterns to proto message types"
      meta={mappings ? `${plural(mappings.length, 'mapping')} configured` : null}
      scroll="fill"
      actions={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              setImportError('')
              setShowImportModal(true)
            }}
          >
            Import
          </Button>
          <Button variant="secondary" onClick={() => setShowExportModal(true)}>
            Export
          </Button>
          <Button variant="secondary" onClick={() => void copyAll()}>
            Copy
          </Button>
        </>
      }
    >
      <ConnectionsMappingsTab
        connectionId={connectionId}
        initial={initial}
      />

      {showImportModal && (
        <ImportMappingsModal
          onClose={() => setShowImportModal(false)}
          parseText={parseText}
          parseFile={parseFile}
          commit={commit}
          isCommitting={isCommitting}
          error={importError}
        />
      )}

      {showExportModal && (
        <ExportMappingsModal
          onClose={() => setShowExportModal(false)}
          onExport={exportToFile}
          onCopy={exportToClipboard}
        />
      )}
    </SettingsPage>
  )
}
