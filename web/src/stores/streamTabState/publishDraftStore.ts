import { z } from 'zod'
import { hasOwn } from '@/utils/hasOwn'
import { createStreamScopedStore, type StreamScope } from './index'

const headerDraftSchema = z.object({ key: z.string(), value: z.string() })

export type HeaderDraft = z.infer<typeof headerDraftSchema>

/** Per-pattern draft (subject pattern is the inner key). Headers are left out until one is added. */
const patternDraftSchema = z.object({
  wildcards: z.array(z.string()),
  messageJson: z.string(),
  headers: z.array(headerDraftSchema).optional(),
})

type PatternDraft = z.infer<typeof patternDraftSchema>

/**
 * Per-stream publish state: lastPattern (selected subject pattern) + per-pattern
 * drafts. Split so switching patterns doesn't wipe another pattern's draft.
 */
export interface PublishDraftEntry {
  lastPattern: string
  drafts: Record<string, PatternDraft>
}

const DEFAULTS: PublishDraftEntry = { lastPattern: '', drafts: {} }
const EMPTY_DRAFT: PatternDraft = { wildcards: [], messageJson: '{}' }

/** Backing store. Use the helpers below for ergonomic access. */
const publishDraftStore = createStreamScopedStore<PublishDraftEntry>({
  name: 'publish-draft',
  defaults: DEFAULTS,
  version: 1,
  schema: z.object({ lastPattern: z.string(), drafts: z.record(z.string(), patternDraftSchema) }),
})

// ---- Convenience API ---------------------------------------------------

/** React hook returning the current entry + a partial patcher. */
export function usePublishDraftEntry(scope: StreamScope) {
  return publishDraftStore.useEntry(scope)
}

/** Imperative read. */
export function getPublishDraftEntry(scope: StreamScope): PublishDraftEntry {
  return publishDraftStore.get(scope)
}

/** Pull a single pattern's draft out of the entry, or defaults. */
export function getPatternDraft(entry: PublishDraftEntry, pattern: string): PatternDraft {
  return hasOwn(entry.drafts, pattern) ? entry.drafts[pattern] : EMPTY_DRAFT
}

/** Update which pattern is "selected" for this stream. */
export function setLastPattern(scope: StreamScope, pattern: string): void {
  publishDraftStore.set(scope, { lastPattern: pattern })
}

/** Update one pattern's draft. Always rewrites the full drafts map. */
export function setPatternDraft(scope: StreamScope, pattern: string, patch: Partial<PatternDraft>): void {
  const current = publishDraftStore.get(scope)
  const next = { ...getPatternDraft(current, pattern), ...patch }
  publishDraftStore.set(scope, {
    drafts: { ...current.drafts, [pattern]: next },
  })
}

/** Remove a single pattern's draft (used when subject is no longer valid). */
export function clearPatternDraft(scope: StreamScope, pattern: string): void {
  const current = publishDraftStore.get(scope)
  if (!hasOwn(current.drafts, pattern)) return
  const nextDrafts = { ...current.drafts }
  delete nextDrafts[pattern]
  publishDraftStore.set(scope, { drafts: nextDrafts })
}

/** Drop every entry (e.g. on logout). */
export function clearAllPublishDrafts(): void {
  publishDraftStore.clearAll()
}
