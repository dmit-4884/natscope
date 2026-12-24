import { useCallback } from 'react'
import { z } from 'zod'
import type { ConsumerCreateRequest } from '@/types/management'
import type { StreamConfig } from '@/types/nats'
import { createDraftStore, type StreamScope } from './draftStore'

const modeSchema = z.enum(['form', 'json'])

export type EditorMode = z.infer<typeof modeSchema>

/** A config as the form left it. It may be half filled in, so only the server judges its fields. */
const config = <T extends object>() => z.custom<T>((value) => typeof value === 'object' && value !== null).nullable()

/** The text of the JSON view while it is no configuration; the draft holds the last one that was. */
const brokenJson = z.string().nullable()

/** The Config tab of a stream. */
const streamEdit = createDraftStore({
  name: 'stream-config',
  schema: z.object({
    isEditing: z.boolean(),
    editorMode: modeSchema,
    formDraft: config<StreamConfig>(),
    /** The config the edit started from; the difference to the draft is what the user changed. */
    formBase: config<StreamConfig>(),
    jsonText: brokenJson,
  }),
  empty: { isEditing: false, editorMode: 'form', formDraft: null, formBase: null, jsonText: null },
})

/** The Consumers tab of a stream: the selection, the search and the form. */
const consumerEdit = createDraftStore({
  name: 'consumers',
  schema: z.object({
    selectedName: z.string().nullable(),
    searchQuery: z.string(),
    isCreating: z.boolean(),
    isEditing: z.boolean(),
    editorMode: modeSchema,
    formDraft: config<ConsumerCreateRequest>(),
    /** The config an edit started from; null while the form creates a consumer. */
    formBase: config<ConsumerCreateRequest>(),
    jsonText: brokenJson,
  }),
  empty: {
    selectedName: null,
    searchQuery: '',
    isCreating: false,
    isEditing: false,
    editorMode: 'form',
    formDraft: null,
    formBase: null,
    jsonText: null,
  },
})

export function useStreamEditDraft(scope: StreamScope) {
  const [draft, patch] = streamEdit.useDraft(scope)
  return { ...draft, patch, clear: () => streamEdit.clear(scope) }
}

export function useConsumerEditDraft(scope: StreamScope) {
  const [draft, patchDraft] = consumerEdit.useDraft(scope)
  const patch = useCallback(
    // The text goes along with the draft it was typed over.
    (change: Parameters<typeof patchDraft>[0]) => patchDraft(change.formDraft === null ? { ...change, jsonText: null } : change),
    [patchDraft],
  )
  return { ...draft, patch }
}

/** The edits of configurations read through a connection that may lead to another server now. */
export function dropConfigEdits(connectionId: string): void {
  streamEdit.dropConnection(connectionId)
  consumerEdit.dropConnection(connectionId)
}
