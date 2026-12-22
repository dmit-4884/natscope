import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { createMapping, importMappings, deleteMapping, updateMapping, type MappingPatch } from '@/api/mappings'
import type { Framing } from '@/api/framing'
import { invalidateDecodedValues } from '@/hooks/invalidateDecodedValues'
import { mappingKeys } from '../queries/mappingKeys'

function invalidateMappings(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: mappingKeys.all })
  invalidateDecodedValues(queryClient)
}

export function useCreateMapping() {
  const queryClient = useQueryClient()

  return useMutation({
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
    onSuccess: () => invalidateMappings(queryClient),
  })
}

export function useImportMappings() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: importMappings,
    onSuccess: () => invalidateMappings(queryClient),
  })
}

export function useDeleteMapping() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: deleteMapping,
    onSuccess: () => invalidateMappings(queryClient),
  })
}

export function useUpdateMapping() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: MappingPatch }) => updateMapping(id, patch),
    onSuccess: () => invalidateMappings(queryClient),
  })
}
