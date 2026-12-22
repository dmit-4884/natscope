import { describe, it, expect, vi } from 'vitest'

const saved = vi.hoisted(() => {
  const draft = { wildcards: [], messageJson: '{"kept":true}' }
  const entry = (drafts: object) => ({ data: { lastPattern: 'orders.*', drafts }, updatedAt: Date.now() })
  const items = new Map([
    [
      'natscope:stream-scope:publish-draft',
      JSON.stringify({ state: { entries: { ':GOOD': entry({ 'orders.*': draft }), ':BROKEN': entry({ constructor: { wildcards: [''] } }) } }, version: 1 }),
    ],
  ])
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  })
  return { draft }
})

import { clearPatternDraft, getPatternDraft, getPublishDraftEntry, setPatternDraft } from './publishDraftStore'

const scope = (streamName: string) => ({ connectionUrl: null, streamName })
const draftOf = (streamName: string, pattern: string) => getPatternDraft(getPublishDraftEntry(scope(streamName)), pattern)

describe('publishDraftStore', () => {
  it.each(['constructor', 'toString', '__proto__'])('treats the subject %s as any other', (pattern) => {
    expect(draftOf('NEW', pattern)).toEqual({ wildcards: [], messageJson: '{}' })

    setPatternDraft(scope('NEW'), pattern, { messageJson: '{"id":1}' })
    expect(draftOf('NEW', pattern)).toEqual({ wildcards: [], messageJson: '{"id":1}' })

    clearPatternDraft(scope('NEW'), pattern)
    expect(draftOf('NEW', pattern).messageJson).toBe('{}')
  })

  it('restores a saved draft and drops one that has another shape', () => {
    expect(draftOf('GOOD', 'orders.*')).toEqual(saved.draft)
    expect(getPublishDraftEntry(scope('BROKEN'))).toEqual({ lastPattern: '', drafts: {} })
  })
})
