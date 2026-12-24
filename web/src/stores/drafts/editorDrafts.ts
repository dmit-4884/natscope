import { z } from 'zod'
import type { ConsumerCreateRequest, StreamCreateRequest } from '@/types/management'
import { createDraftStore, type StreamScope } from './draftStore'

const modeSchema = z.enum(['form', 'json'])

export type EditorMode = z.infer<typeof modeSchema>

/** A config as the form left it. It may be half filled in, so only the server judges its fields. */
const config = <T extends object>() => z.custom<T>((value) => typeof value === 'object' && value !== null).nullable()

/** The Config tab of a stream. */
const streamEdit = createDraftStore({
  name: 'stream-config',
  schema: z.object({
    isEditing: z.boolean(),
    editorMode: modeSchema,
    formDraft: config<StreamCreateRequest>(),
    /** The config the edit started from; the difference to the draft is what the user changed. */
    formBase: config<StreamCreateRequest>(),
  }),
  empty: { isEditing: false, editorMode: 'form', formDraft: null, formBase: null },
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
  }),
  empty: {
    selectedName: null,
    searchQuery: '',
    isCreating: false,
    isEditing: false,
    editorMode: 'form',
    formDraft: null,
    formBase: null,
  },
})

export function useStreamEditDraft(scope: StreamScope) {
  const [draft, patch] = streamEdit.useDraft(scope)
  return { ...draft, patch, clear: () => streamEdit.clear(scope) }
}

export function useConsumerEditDraft(scope: StreamScope) {
  const [draft, patch] = consumerEdit.useDraft(scope)
  return { ...draft, patch }
}

/** The edits of configurations read through a connection that may lead to another server now. */
export function dropConfigEdits(connectionId: string): void {
  streamEdit.dropConnection(connectionId)
  consumerEdit.dropConnection(connectionId)
}
