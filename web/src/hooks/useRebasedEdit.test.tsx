import { describe, expect, it } from 'vitest'
import { useState } from 'react'
import { act, renderHook } from '@testing-library/react'
import { useRebasedEdit } from './useRebasedEdit'

interface Config {
  description: string
  max_msgs: number
}

const saved: Config = { description: 'old', max_msgs: 100 }

function edit(start: { isEditing: boolean; formDraft: Config | null; formBase: Config | null }) {
  return renderHook(
    ({ current, isTextBroken }: { current: Config | null; isTextBroken?: boolean }) => {
      const [draft, setDraft] = useState(start)
      const patch = useState(() => (change: Partial<typeof start>) => setDraft((previous) => ({ ...previous, ...change })))[0]
      return { draft, patch, state: useRebasedEdit({ ...draft, current, editedAt: 1000, onChange: patch, isTextBroken }) }
    },
    { initialProps: { current: saved as Config | null, isTextBroken: false } },
  )
}

describe('useRebasedEdit', () => {
  it('starts from the configuration on the server and says nothing', () => {
    const { result } = edit({ isEditing: false, formDraft: null, formBase: null })
    act(() => result.current.patch({ isEditing: true }))

    expect(result.current.draft).toEqual({ isEditing: true, formDraft: saved, formBase: saved })
    expect(result.current.state).toEqual({ resumedAt: null, changed: [], contested: [], merged: [], isWaiting: false })
  })

  it('continues an earlier edit on top of what others changed since', () => {
    const { result, rerender } = edit({
      isEditing: true,
      formBase: { description: 'old', max_msgs: 90 },
      formDraft: { description: 'mine', max_msgs: 90 },
    })
    expect(result.current.draft.formDraft).toEqual({ description: 'mine', max_msgs: 100 })
    expect(result.current.state).toEqual({ resumedAt: 1000, changed: ['max_msgs'], contested: [], merged: [], isWaiting: false })

    rerender({ current: { description: 'theirs', max_msgs: 100 }, isTextBroken: false })
    expect(result.current.draft.formDraft?.description).toBe('mine')
    expect(result.current.state).toMatchObject({ changed: ['max_msgs', 'description'], contested: ['description'], merged: [] })
  })

  it('leaves the draft alone while its text is broken, and moves it along once the text is whole', () => {
    const { result, rerender } = edit({ isEditing: true, formBase: saved, formDraft: saved })

    rerender({ current: { ...saved, max_msgs: 77 }, isTextBroken: true })
    expect(result.current.draft).toMatchObject({ formDraft: saved, formBase: saved })
    expect(result.current.state).toMatchObject({ changed: ['max_msgs'], isWaiting: true })

    act(() => result.current.patch({ formDraft: { ...saved, description: 'mine' } }))
    rerender({ current: { ...saved, max_msgs: 77 }, isTextBroken: false })
    expect(result.current.draft.formDraft).toEqual({ description: 'mine', max_msgs: 77 })
    expect(result.current.state).toMatchObject({ changed: ['max_msgs'], isWaiting: false })
  })

  it('forgets the notes once the edit ends', () => {
    const { result } = edit({ isEditing: true, formBase: { ...saved, max_msgs: 1 }, formDraft: { ...saved, max_msgs: 1 } })
    act(() => result.current.patch({ isEditing: false, formDraft: null, formBase: null }))
    expect(result.current.state).toEqual({ resumedAt: null, changed: [], contested: [], merged: [], isWaiting: false })
  })
})
