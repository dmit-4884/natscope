import { useMutation, useQueryClient } from '@tanstack/react-query'
import { createMapping, importMappings, deleteMapping, updateMapping, type MappingPatch } from '@/api/mappings'
import type { Framing } from '@/api/framing'
import { sharedDataChanged } from '@/hooks/sharedData'

export function useCreateMapping() {
  const queryClient = useQueryClient()

  return useMutation({
    meta: { action: 'create the mapping' },
    mutationFn: ({
      pattern,
      messageType,
      sourceId,
      framing,
      pinnedFingerprint,
    }: {
      pattern: string
      messageType: string
      sourceId: string
      framing?: Framing
      pinnedFingerprint?: string
    }) => createMapping(pattern, messageType, sourceId, framing, pinnedFingerprint),
    onSuccess: () => sharedDataChanged(queryClient, 'mappings'),
  })
}

export function useImportMappings() {
  const queryClient = useQueryClient()

  return useMutation({
    meta: { action: 'import the mappings' },
    mutationFn: importMappings,
    onSuccess: () => sharedDataChanged(queryClient, 'mappings'),
  })
}

export function useDeleteMapping() {
  const queryClient = useQueryClient()

  return useMutation({
    meta: { action: 'delete the mapping' },
    mutationFn: deleteMapping,
    onSuccess: () => sharedDataChanged(queryClient, 'mappings'),
  })
}

export function useUpdateMapping() {
  const queryClient = useQueryClient()

  return useMutation({
    meta: { action: 'save the mapping' },
    mutationFn: ({ id, patch }: { id: string; patch: MappingPatch }) => updateMapping(id, patch),
    onSuccess: () => sharedDataChanged(queryClient, 'mappings'),
  })
}
