import type { MessageHeaders } from '@/types/messages'
import { toMessageHeaders } from '@/utils/messageHeaders'
import { tsToMillis } from '@/utils/timestamp'
import { historyClient } from './grpc/clients'

export interface PublishHistoryEntry {
  id: string
  connection_id?: string
  stream: string
  subject: string
  subject_pattern?: string
  encoding_type: string
  message_type?: string
  payload_json: string
  payload_size: number
  /** Only the beginning of the payload was kept. */
  payload_truncated: boolean
  sequence?: number
  success: boolean
  duplicate: boolean
  headers?: MessageHeaders
  error?: string
  created_at: number
}

type PbEntry = Awaited<ReturnType<typeof historyClient.listPublishHistory>>['entries'][number]

const toEntry = (item: PbEntry): PublishHistoryEntry => ({
  id: item.id,
  connection_id: item.connectionId,
  stream: item.stream,
  subject: item.subject,
  subject_pattern: item.subjectPattern,
  encoding_type: item.encodingType,
  message_type: item.messageType,
  payload_json: item.payloadJson,
  payload_size: item.payloadSize,
  payload_truncated: item.payloadTruncated,
  sequence: item.sequence != null ? Number(item.sequence) : undefined,
  success: item.success,
  duplicate: item.duplicate,
  headers: toMessageHeaders(item.headers),
  error: item.error,
  created_at: tsToMillis(item.createdAt),
})

/** What the first look at the history takes, and the most the server puts into one page. */
const [FIRST_PAGE, LARGEST_PAGE] = [200, 500]

/** The newest entries, or all of them. */
export async function getPublishHistory(
  connectionId: string,
  { stream, all }: { stream?: string; all: boolean },
  signal?: AbortSignal,
): Promise<{ entries: PublishHistoryEntry[]; hasOlder: boolean }> {
  const entries: PublishHistoryEntry[] = []
  let pageToken = ''
  do {
    const page = await historyClient.listPublishHistory({ connectionId, stream, pageSize: all ? LARGEST_PAGE : FIRST_PAGE, pageToken }, { signal })
    entries.push(...page.entries.map(toEntry))
    pageToken = page.nextPageToken ?? ''
  } while (all && pageToken)
  return { entries, hasOlder: pageToken !== '' }
}
