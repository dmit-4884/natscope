import { useMutation, useQueryClient } from '@tanstack/react-query'
import { getErrorMessage } from '@/api/errors'
import { exportWorkspace, importWorkspace, type SectionReport, type WorkspaceStrategy } from '@/api/workspace'
import { forgetMovedConnections, useConnections } from '@/contexts/connection'
import { sharedDataChanged } from '@/hooks/sharedData'
import { datedFileName, downloadBlob } from '@/utils/download'
import { toast } from '@/utils/toast'
import type { WorkspaceFile } from '../queries/useWorkspace'

export function useExportWorkspace() {
  return useMutation({
    mutationFn: (keys: string[]) => exportWorkspace(keys),
    onSuccess: (bytes) => {
      downloadBlob(new Blob([bytes], { type: 'application/json' }), datedFileName('natscope-workspace', 'json'))
      toast.success('Workspace exported — secrets (credentials, tokens, TLS keys) were not included')
    },
    onError: (e) => toast.error(`Export failed: ${getErrorMessage(e)}`),
  })
}

interface ImportVariables {
  file: WorkspaceFile
  keys: string[]
  strategy: WorkspaceStrategy
  planId: string
}

interface ImportCallbacks {
  onImported: (reports: SectionReport[], file: WorkspaceFile) => void
  onError: (error: unknown) => void
  onSettled: () => void
}

/** Imports a file as its preview said. The page shows the outcome, a failure too. */
export function useImportWorkspace({ onImported, onError, onSettled }: ImportCallbacks) {
  const queryClient = useQueryClient()
  const { data: connections = [] } = useConnections()
  return useMutation({
    mutationFn: ({ file, keys, strategy, planId }: ImportVariables) => importWorkspace(file.bytes, keys, strategy, planId),
    onSuccess: (reports, { file }) => onImported(reports, file),
    onError,
    // An import can touch connections, sources, mappings, templates and settings, and with them every decoded message.
    // The preview of the open file goes stale the same way.
    onSettled: () => {
      onSettled()
      sharedDataChanged(queryClient, 'everything')
      void forgetMovedConnections(queryClient, connections)
    },
  })
}
