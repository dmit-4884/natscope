import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  createConnection,
  updateConnection,
  deleteConnection,
  testConnection,
  duplicateConnection,
  importCliContexts,
  type CliContextFile,
  type CreateConnectionRequest,
  type UpdateConnectionRequest,
  type TestConnectionRequest,
} from '@/api/connections'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { connectionKeys } from '../queries/connectionKeys'

export function useCreateConnection({ silent = false }: { silent?: boolean } = {}) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (connection: CreateConnectionRequest) => createConnection(connection),
    meta: { silent },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: connectionKeys.all })
    },
  })
}

export function useUpdateConnection({ silent = false }: { silent?: boolean } = {}) {
  const queryClient = useQueryClient()

  return useMutation({
    meta: { silent },
    mutationFn: ({ id, connection }: { id: string; connection: UpdateConnectionRequest }) =>
      updateConnection(id, connection),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: connectionKeys.all })
      // The connection may point at another server or account now, so nothing read through it still holds.
      queryClient.resetQueries({ queryKey: [CONNECTION_QUERY_PREFIX, id] })
    },
  })
}

export function useDeleteConnection() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ id }: { id: string }) => deleteConnection(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: connectionKeys.all })
    },
  })
}

export function useTestConnection({ silent = false }: { silent?: boolean } = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (req: TestConnectionRequest) => testConnection(req),
    meta: { silent },
    onSettled: (_data, _err, req) => {
      if (req.connectionId) {
        queryClient.invalidateQueries({ queryKey: connectionKeys.all })
      }
    },
  })
}

export function useDuplicateConnection() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => duplicateConnection(id, name),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: connectionKeys.all })
    },
  })
}

export function useImportCliContexts() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ names, files }: { names: string[]; files: CliContextFile[] }) => importCliContexts(names, files),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: connectionKeys.all })
    },
  })
}
