import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { listSchemaTypes, searchSchemaTypes, describeSchemaType, getProtoMessageExample, getSchemaStatus } from '@/api/proto'
import { decodeMessage, decodeWire, detectMessageType, type TypeCandidate } from '@/api/decode'

export const protoKeys = {
  all: ['proto'] as const,
  types: (sourceId?: string) => [...protoKeys.all, 'types', sourceId ?? ''] as const,
  search: (query: string) => [...protoKeys.all, 'search', query] as const,
  description: (sourceId: string, fullName: string, reachable: boolean, fingerprint = '') =>
    [...protoKeys.all, 'description', sourceId, fullName, reachable, fingerprint] as const,
  example: (sourceId: string, fullName: string) => [...protoKeys.all, 'example', sourceId, fullName] as const,
  wire: (dataBase64: string) => [...protoKeys.all, 'wire', dataBase64] as const,
  candidates: (dataBase64: string) => [...protoKeys.all, 'candidates', dataBase64] as const,
  status: () => [...protoKeys.all, 'status'] as const,
}

export function useSchemaTypes(sourceId?: string) {
  return useQuery({
    queryKey: protoKeys.types(sourceId),
    queryFn: () => listSchemaTypes(sourceId),
  })
}

/** The types that hold the text in a name or a comment, their members included; an empty text asks for nothing. */
export function useTypeSearch(text: string) {
  const query = text.trim()
  return useQuery({
    queryKey: protoKeys.search(query),
    queryFn: () => searchSchemaTypes(query),
    enabled: query !== '',
    placeholderData: (previous) => previous,
  })
}

export function useMessageTypes() {
  const query = useSchemaTypes()
  const messages = useMemo(() => (query.data ?? []).filter((t) => t.kind === 'message'), [query.data])
  return { messages, isLoading: query.isLoading, isLoadingError: query.isLoadingError, error: query.error, refetch: query.refetch }
}

export function useTypeDescription(
  sourceId: string | null,
  fullName: string | null,
  includeReachable = false,
  fingerprint?: string,
  refetchInterval?: number,
) {
  return useQuery({
    refetchInterval,
    queryKey: protoKeys.description(sourceId ?? '', fullName ?? '', includeReachable, fingerprint),
    queryFn: () => describeSchemaType(sourceId!, fullName!, includeReachable, fingerprint),
    enabled: !!sourceId && !!fullName,
  })
}

export function useMessageExample(sourceId: string | null, fullName: string | null) {
  return useQuery({
    queryKey: protoKeys.example(sourceId ?? '', fullName ?? ''),
    queryFn: async () => (await getProtoMessageExample(sourceId!, fullName!)).example,
    enabled: !!sourceId && !!fullName,
  })
}

export function useWireDump(dataBase64: string) {
  return useQuery({
    queryKey: protoKeys.wire(dataBase64),
    queryFn: () => decodeWire(dataBase64),
    enabled: dataBase64 !== '',
    staleTime: Infinity,
  })
}

/** The payload read as a type the user picked. */
export function useDecodedAs(dataBase64: string, type: Pick<TypeCandidate, 'messageType' | 'sourceId' | 'framing'> | null) {
  return useQuery({
    queryKey: [...protoKeys.all, 'decodedAs', type?.sourceId, type?.messageType, type?.framing?.kind, dataBase64],
    queryFn: () => decodeMessage({ data_base64: dataBase64, message_type: type!.messageType, source_id: type!.sourceId, framing: type!.framing }),
    enabled: type !== null,
  })
}

export function useTypeCandidates(dataBase64: string, enabled: boolean) {
  return useQuery({
    queryKey: protoKeys.candidates(dataBase64),
    queryFn: () => detectMessageType(dataBase64),
    enabled: enabled && dataBase64 !== '',
  })
}

export function useSchemaStatus() {
  return useQuery({ queryKey: protoKeys.status(), queryFn: getSchemaStatus })
}
