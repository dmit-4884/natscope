import { describe, expect, it } from 'vitest'
import { rebaseEdit } from './rebaseEdit'

interface Config {
  description?: string
  max_msgs?: number
  max_bytes?: number
  subjects?: string[]
}

describe('rebaseEdit', () => {
  it('keeps the edited fields and takes the others from the current configuration', () => {
    const base: Config = { description: 'old', max_msgs: 100, max_bytes: -1, subjects: ['a'] }
    const draft: Config = { ...base, description: 'mine' }
    const current: Config = { ...base, max_msgs: 80, max_bytes: 100_000 }

    expect(rebaseEdit(base, draft, current)).toEqual({
      draft: { ...current, description: 'mine' },
      changed: ['max_msgs', 'max_bytes'],
      contested: [],
      merged: [],
    })
  })

  it('names the fields both sides changed, unless they agree', () => {
    const base: Config = { description: 'old', max_msgs: 100 }

    expect(rebaseEdit(base, { description: 'mine', max_msgs: 80 }, { description: 'theirs', max_msgs: 80 })).toEqual({
      draft: { description: 'mine', max_msgs: 80 },
      changed: ['description', 'max_msgs'],
      contested: ['description'],
      merged: [],
    })
  })

  it('follows a field that was removed, on either side', () => {
    const base: Config = { description: 'old', max_msgs: 100 }

    expect(rebaseEdit(base, base, { max_msgs: 100 }).draft).toEqual({ max_msgs: 100 })
    expect(rebaseEdit(base, { max_msgs: 100 }, { ...base, max_msgs: 5 }).draft).toEqual({ max_msgs: 5 })
  })

  it('joins the entries both sides added to a list and drops what either removed', () => {
    expect(rebaseEdit<Config>({ subjects: ['a', 'b', 'c'] }, { subjects: ['a', 'c', 'mine'] }, { subjects: ['a', 'b', 'theirs'] })).toEqual({
      draft: { subjects: ['a', 'mine', 'theirs'] },
      changed: ['subjects'],
      contested: [],
      merged: ['subjects'],
    })
  })
})
