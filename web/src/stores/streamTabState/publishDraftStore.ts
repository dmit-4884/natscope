import { createStreamScopedStore, type StreamScope } from './index'

export interface HeaderDraft {
  key: string
  value: string
}

/** Per-pattern draft (subject pattern is the inner key). */
export interface PatternDraft {
  wildcards: string[]
  messageJson: string
  /** Optional, omitted entirely when no headers were ever added. */
  headers?: HeaderDraft[]
}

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
  return entry.drafts[pattern] ?? EMPTY_DRAFT
}

/** Update which pattern is "selected" for this stream. */
export function setLastPattern(scope: StreamScope, pattern: string): void {
  publishDraftStore.set(scope, { lastPattern: pattern })
}

/** Update one pattern's draft. Always rewrites the full drafts map. */
export function setPatternDraft(scope: StreamScope, pattern: string, patch: Partial<PatternDraft>): void {
  const current = publishDraftStore.get(scope)
  const prev = current.drafts[pattern] ?? EMPTY_DRAFT
  const next = { ...prev, ...patch }
  publishDraftStore.set(scope, {
    drafts: { ...current.drafts, [pattern]: next },
  })
}

/** Remove a single pattern's draft (used when subject is no longer valid). */
export function clearPatternDraft(scope: StreamScope, pattern: string): void {
  const current = publishDraftStore.get(scope)
  if (!(pattern in current.drafts)) return
  const nextDrafts = { ...current.drafts }
  delete nextDrafts[pattern]
  publishDraftStore.set(scope, { drafts: nextDrafts })
}

/** Drop every entry (e.g. on logout). */
export function clearAllPublishDrafts(): void {
  publishDraftStore.clearAll()
}
