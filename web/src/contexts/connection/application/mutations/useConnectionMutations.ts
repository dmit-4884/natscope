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
  type SavedConnection,
  type UpdateConnectionRequest,
  type TestConnectionRequest,
} from '@/api/connections'
import { sharedDataChanged } from '@/hooks/sharedData'
import { connectionKeys } from '../queries/connectionKeys'

export function useCreateConnection({ silent = false }: { silent?: boolean } = {}) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (connection: CreateConnectionRequest) => createConnection(connection),
    meta: { silent },
    onSuccess: (created) => {
      // In the list at once, as its pages open right away and look it up there.
      queryClient.setQueryData<SavedConnection[]>(connectionKeys.all, (list) => list && [...list, created])
      sharedDataChanged(queryClient, 'connections')
    },
  })
}

export function useUpdateConnection({ silent = false }: { silent?: boolean } = {}) {
  const queryClient = useQueryClient()

  return useMutation({
    meta: { silent },
    mutationFn: ({ id, connection }: { id: string; connection: UpdateConnectionRequest }) =>
      updateConnection(id, connection),
    onSuccess: () => sharedDataChanged(queryClient, 'connections'),
  })
}

export function useDeleteConnection() {
  const queryClient = useQueryClient()

  return useMutation({
    meta: { action: 'delete the connection' },
    mutationFn: ({ id }: { id: string }) => deleteConnection(id),
    onSuccess: () => sharedDataChanged(queryClient, 'connections'),
  })
}

export function useTestConnection({ silent = false }: { silent?: boolean } = {}) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (req: TestConnectionRequest) => testConnection(req),
    meta: { silent },
    onSettled: (_data, _err, req) => {
      if (req.connectionId) {
        sharedDataChanged(queryClient, 'connections')
      }
    },
  })
}

export function useDuplicateConnection() {
  const queryClient = useQueryClient()

  return useMutation({
    meta: { action: 'copy the connection' },
    mutationFn: ({ id, name }: { id: string; name: string }) => duplicateConnection(id, name),
    onSuccess: () => sharedDataChanged(queryClient, 'connections'),
  })
}

export function useImportCliContexts() {
  const queryClient = useQueryClient()

  return useMutation({
    meta: { action: 'import the connections' },
    mutationFn: ({ names, files }: { names: string[]; files: CliContextFile[] }) => importCliContexts(names, files),
    onSettled: () => sharedDataChanged(queryClient, 'connections'),
  })
}
