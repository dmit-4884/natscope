import { z } from 'zod'
import { createDraftStore } from './draftStore'
import { encodingSchema, headersSchema } from './messageParts'

const DEFAULT_REQUEST_TIMEOUT_MS = 5000

const MAX_RECENT_SUBJECTS = 10

const requestDraftSchema = z.object({
  subject: z.string(),
  payload: z.string(),
  encoding: encodingSchema,
  headers: headersSchema,
  timeoutMs: z.number().int().positive(),
  recentSubjects: z.array(z.string()),
  replyTypes: z.record(z.string(), z.string()),
  requestTypes: z.record(z.string(), z.object({ messageType: z.string(), sourceId: z.string() })),
})

export type RequestDraft = z.infer<typeof requestDraftSchema>

const store = createDraftStore<RequestDraft>({
  name: 'request',
  schema: requestDraftSchema,
  empty: {
    subject: '',
    payload: '',
    encoding: 'auto',
    headers: [],
    timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    recentSubjects: [],
    replyTypes: {},
    requestTypes: {},
  },
  shrink: (draft) => ({ ...draft, payload: '' }),
})

export function useRequestDraft(connectionId: string) {
  const [{ value, savedIn }, patch] = store.useDraft({ connectionId })
  return [value, patch, savedIn !== 'nowhere'] as const
}

export function getRequestDraft(connectionId: string): RequestDraft {
  return store.get({ connectionId })
}

/** The request somebody typed on a connection, or null. */
export function unsentRequest(connectionId: string): RequestDraft | null {
  const draft = getRequestDraft(connectionId)
  return draft.payload.trim() !== '' || draft.headers.length > 0 ? draft : null
}

export function patchRequestDraft(connectionId: string, patch: Partial<RequestDraft>): void {
  store.patch({ connectionId }, patch)
}

export function withRecentSubject(recent: string[], subject: string): string[] {
  return [subject, ...recent.filter((s) => s !== subject)].slice(0, MAX_RECENT_SUBJECTS)
}
