import { skipToken, useQuery } from '@tanstack/react-query'
import { listSections, validateWorkspace, type WorkspaceStrategy } from '@/api/workspace'

const workspaceKeys = {
  sections: ['workspace', 'sections'] as const,
  preview: (file: WorkspaceFile | null, strategy: WorkspaceStrategy, keys: string[]) => ['workspace', 'preview', file, strategy, keys] as const,
}

/** An opened workspace file; the id tells two files of one name apart. */
export interface WorkspaceFile {
  id: number
  name: string
  bytes: Uint8Array<ArrayBuffer>
}

export function useWorkspaceSections() {
  return useQuery({ queryKey: workspaceKeys.sections, queryFn: listSections })
}

/** What an import of the file would do. It counts for this file, strategy and choice of sections alone. */
export function useWorkspacePreview(file: WorkspaceFile | null, strategy: WorkspaceStrategy, keys: string[]) {
  return useQuery({
    queryKey: workspaceKeys.preview(file, strategy, keys),
    // The hash leaves the bytes out.
    queryKeyHashFn: () => `workspace-preview-${file?.id}-${strategy}-${keys.join()}`,
    queryFn: file ? () => validateWorkspace(file.bytes, keys, strategy) : skipToken,
    // The rows stay in place while a choice of sections is checked; a new file or strategy starts over.
    placeholderData: (previous, query) =>
      query?.queryKey[2] === file && query.queryKey[3] === strategy ? previous : undefined,
    staleTime: 0,
    gcTime: 0,
  })
}
