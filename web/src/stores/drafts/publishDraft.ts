import { useCallback, useMemo } from 'react'
import { z } from 'zod'
import { hasOwn } from '@/utils/hasOwn'
import { createDraftStore, type StreamScope } from './draftStore'
import { encodingSchema, headersSchema } from './messageParts'

const publishOptionsSchema = z.object({
  ttl: z.string(),
  increment: z.string(),
  schedule: z.object({
    enabled: z.boolean(),
    kind: z.enum(['at', 'every', 'cron']),
    at: z.string(),
    every: z.string(),
    cron: z.string(),
    timeZone: z.string(),
    target: z.string(),
    ttl: z.string(),
  }),
})

export type PublishOptions = z.infer<typeof publishOptionsSchema>

export const EMPTY_PUBLISH_OPTIONS: PublishOptions = {
  ttl: '',
  increment: '',
  schedule: { enabled: false, kind: 'at', at: '', every: '', cron: '', timeZone: '', target: '', ttl: '' },
}

/** The stored message a draft was made from. */
const originalSchema = z.object({
  /** The payload as it was stored. */
  dataBase64: z.string(),
  /** What the editor shows of it. As long as the text is this one, the stored payload goes out byte for byte. */
  text: z.string(),
  /** What a payload built from the text would lack, as the end of a sentence about the stored one. */
  loss: z.string().optional(),
})



/** Everything that decides what a publish sends. */
const messageDraftSchema = z.object({
  wildcards: z.array(z.string()),
  messageJson: z.string(),
  headers: headersSchema,
  encoding: encodingSchema,
  options: publishOptionsSchema,
  original: originalSchema.optional(),
  /** The placeholders a stored message came with, such as {{uuid}}. They are a part of it, so nobody fills them in. */
  literal: z.array(z.string()).optional(),
  /** Headers of the stored message that the draft does not take over. */
  leftOut: z.array(z.string()).optional(),
})

export type MessageDraft = z.infer<typeof messageDraftSchema>

const EMPTY_MESSAGE: MessageDraft = { wildcards: [], messageJson: '{}', headers: [], encoding: 'auto', options: EMPTY_PUBLISH_OPTIONS }

/** A stream has one message draft per subject pattern, so a look at another pattern loses nothing. */
const store = createDraftStore({
  name: 'publish',
  empty: { pattern: '', messages: {} },
  schema: z.object({ pattern: z.string(), messages: z.record(z.string(), messageDraftSchema) }),
  // The message being written is the one too large; those of the other patterns still fit.
  shrink: ({ pattern, messages }) => ({
    pattern,
    messages: Object.fromEntries(Object.entries(messages).filter(([key]) => key !== pattern)),
  }),
})

const messageOf = (messages: Record<string, MessageDraft>, pattern: string) =>
  hasOwn(messages, pattern) ? messages[pattern] : EMPTY_MESSAGE

/** Changes the message of the selected pattern, read from the store so calls in one tick build on each other. */
function patchMessage(scope: StreamScope, change: Partial<MessageDraft>): void {
  const { pattern, messages } = store.get(scope)
  if (!pattern) return
  store.patch(scope, { messages: { ...messages, [pattern]: { ...messageOf(messages, pattern), ...change } } })
}

/** Puts a message into the publish form of a stream; what `message` leaves out goes back to its default. Returns what undoes it. */
export function loadPublishDraft(scope: StreamScope, pattern: string, message: Partial<MessageDraft>): () => void {
  const previous = store.get(scope)
  store.patch(scope, { pattern })
  patchMessage(scope, { ...EMPTY_MESSAGE, ...message })
  return () => store.patch(scope, previous)
}

export function getPublishDraft(scope: StreamScope): MessageDraft & { pattern: string } {
  const { pattern, messages } = store.get(scope)
  return { pattern, ...messageOf(messages, pattern) }
}

/** The messages somebody typed for the streams of a connection. */
export function unsentMessages(connectionId: string): { streamName: string; pattern: string; message: MessageDraft }[] {
  return store.ofConnection(connectionId).flatMap(({ streamName, value }) =>
    Object.entries(value.messages)
      .filter(([, { messageJson, headers }]) => messageJson.trim() !== EMPTY_MESSAGE.messageJson || headers.length > 0)
      .map(([pattern, message]) => ({ streamName, pattern, message })),
  )
}

/** Whether the form of the stream holds something the user would miss. */
export function hasPublishDraft(scope: StreamScope): boolean {
  const { pattern, messages } = store.get(scope)
  return pattern !== '' && hasOwn(messages, pattern)
}

export function usePublishDraft(scope: StreamScope) {
  const [{ value, savedIn }, patch] = store.useDraft(scope)
  const { pattern, messages } = value
  const { connectionId, streamName } = scope
  const setPattern = useCallback((next: string) => patch({ pattern: next }), [patch])
  const setMessage = useCallback(
    (change: Partial<MessageDraft>) => patchMessage({ connectionId, streamName }, change),
    [connectionId, streamName],
  )
  const message = useMemo(() => messageOf(messages, pattern), [messages, pattern])
  return { pattern, message, kept: savedIn !== 'nowhere', setPattern, setMessage }
}
