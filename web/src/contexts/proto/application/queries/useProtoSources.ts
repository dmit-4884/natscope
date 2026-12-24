import { useEffect, useRef } from 'react'
import { useQueries, useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  getProtoSources,
  getProtoSource,
  createProtoSource,
  updateProtoSource,
  deleteProtoSource,
  setSourceEnabled,
  setWatcher,
  validateLocalPath,
  validateRepository,
  type RepositoryProbe,
  refreshSource,
  listSourceRefs,
  selectSourceRef,
  listSourceRevisions,
  uploadSchema,
  getSourceVersions,
  type CreateProtoSourceRequest,
  type SchemaUploadContent,
  type UpdateProtoSourceRequest,
} from '@/api/protoSources'
import { rereadSharedData, sharedDataChanged } from '@/hooks/sharedData'

const CHANGES_POLL_MS = 2_000

const protoSourcesKeys = {
  all: ['protoSources'] as const,
  sources: () => [...protoSourcesKeys.all, 'sources'] as const,
  source: (id: string) => [...protoSourcesKeys.all, 'source', id] as const,
  refs: (sourceId: string) => [...protoSourcesKeys.all, 'refs', sourceId] as const,
  revisions: (sourceId: string) => [...protoSourcesKeys.all, 'revisions', sourceId] as const,
  versions: () => ['protoVersions'] as const,
}

export function useProtoSources() {
  return useQuery({
    queryKey: protoSourcesKeys.sources(),
    queryFn: async () => {
      const result = await getProtoSources()
      return result.items || []
    },
  })
}

export function useProtoSource(id: string | null) {
  return useQuery({
    queryKey: protoSourcesKeys.source(id || ''),
    queryFn: () => getProtoSource(id!),
    enabled: !!id,
  })
}

export function useCreateProtoSource() {
  const queryClient = useQueryClient()
  return useMutation({
    meta: { action: 'add the source' },
    mutationFn: (data: CreateProtoSourceRequest) => createProtoSource(data),
    onSuccess: ({ outcome }) => sharedDataChanged(queryClient, outcome ? 'schemas' : 'sources'),
  })
}

export function useUpdateProtoSource() {
  const queryClient = useQueryClient()
  return useMutation({
    meta: { action: 'save the source' },
    mutationFn: ({ id, data }: { id: string; data: UpdateProtoSourceRequest }) =>
      updateProtoSource(id, data),
    onSuccess: () => sharedDataChanged(queryClient, 'schemas'),
  })
}

export function useDeleteProtoSource() {
  const queryClient = useQueryClient()
  return useMutation({
    meta: { action: 'delete the source' },
    mutationFn: ({ id }: { id: string }) => deleteProtoSource(id),
    onSuccess: () => sharedDataChanged(queryClient, 'schemas'),
  })
}

export function useSetSourceEnabled() {
  const queryClient = useQueryClient()
  return useMutation({
    meta: { action: 'switch the source' },
    mutationFn: ({ sourceId, enabled }: { sourceId: string; enabled: boolean }) =>
      setSourceEnabled(sourceId, enabled),
    onSuccess: () => sharedDataChanged(queryClient, 'schemas'),
  })
}

export function useSetWatcher() {
  const queryClient = useQueryClient()
  return useMutation({
    meta: { action: 'switch the file watcher' },
    mutationFn: ({ sourceId, enabled }: { sourceId: string; enabled: boolean }) =>
      setWatcher(sourceId, enabled),
    onSuccess: () => sharedDataChanged(queryClient, 'sources'),
  })
}

export function useRefreshSource() {
  const queryClient = useQueryClient()
  return useMutation({
    meta: { action: 'refresh the source' },
    mutationFn: ({ sourceId }: { sourceId: string }) => refreshSource(sourceId),
    onSuccess: () => sharedDataChanged(queryClient, 'schemas'),
  })
}

export function useValidateLocalPath() {
  return useMutation({
    mutationFn: ({ path }: { path: string }) => validateLocalPath(path),
  })
}

export function useValidateRepository() {
  return useMutation({ mutationFn: (probe: RepositoryProbe) => validateRepository(probe) })
}

export function useSourceRefs(sourceId: string | null) {
  return useQuery({
    queryKey: protoSourcesKeys.refs(sourceId || ''),
    queryFn: () => listSourceRefs(sourceId!),
    enabled: !!sourceId,
  })
}

export function useSelectSourceRef() {
  const queryClient = useQueryClient()
  return useMutation({
    meta: { action: 'change the revision' },
    mutationFn: ({ sourceId, ref }: { sourceId: string; ref: string }) => selectSourceRef(sourceId, ref),
    onSuccess: () => sharedDataChanged(queryClient, 'schemas'),
  })
}

export function useSourceRevisions(sourceId: string | null) {
  return useQuery({
    queryKey: protoSourcesKeys.revisions(sourceId || ''),
    queryFn: () => listSourceRevisions(sourceId!),
    enabled: !!sourceId,
  })
}

/** The fingerprints of the schema versions each source has stored; a source is missing while they load. */
export function useStoredVersions(sourceIds: string[]): Map<string, Set<string>> {
  return useQueries({
    queries: sourceIds.map((id) => ({ queryKey: protoSourcesKeys.revisions(id), queryFn: () => listSourceRevisions(id) })),
    combine: (results) =>
      new Map(results.flatMap(({ data }, i) => (data ? [[sourceIds[i], new Set(data.map((r) => r.fingerprint))]] : []))),
  })
}

/** Reads the sources and schemas again when the server says they changed: a watched file, a build that ended, another client. */
export function useSourceChanges(): void {
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: protoSourcesKeys.versions(),
    queryFn: ({ signal }) => getSourceVersions(signal),
    refetchInterval: CHANGES_POLL_MS,
    refetchOnWindowFocus: 'always',
    staleTime: 0,
  })
  const seen = useRef(data)
  useEffect(() => {
    const before = seen.current
    seen.current = data
    if (!before || !data) return
    if (before.schemas !== data.schemas) rereadSharedData(queryClient, ['schemas'])
    else if (before.sources !== data.sources) rereadSharedData(queryClient, ['sources'])
  }, [data, queryClient])
}

export function useUploadSchema() {
  const queryClient = useQueryClient()
  return useMutation({
    meta: { action: 'upload the schema' },
    mutationFn: ({ sourceId, content }: { sourceId: string; content: SchemaUploadContent }) => uploadSchema(sourceId, content),
    onSuccess: () => sharedDataChanged(queryClient, 'schemas'),
  })
}
