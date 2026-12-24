import { describe, expect, it } from 'vitest'
import { hasLongWord, LONG_WORD_CHARS } from './longWord'

const word = (length: number) => 'x'.repeat(length)

describe('hasLongWord', () => {
  it.each([
    ['a word of the limit', [word(LONG_WORD_CHARS)], true],
    ['a word one short of it', [word(LONG_WORD_CHARS - 1)], false],
    ['a long word after short ones', ['{}', `{"a":"b","file":"${word(LONG_WORD_CHARS)}"}`], true],
    ['words that only together are long', [`${word(LONG_WORD_CHARS - 1)} ${word(LONG_WORD_CHARS - 1)}`], false],
    ['minified JSON', [JSON.stringify(Array.from({ length: 5_000 }, (_, id) => ({ id })))], false],
    ['no text', [''], false],
  ])('%s', (_, lines, want) => {
    expect(hasLongWord(lines)).toBe(want)
  })

  it('reads words just under the limit in no time', () => {
    const line = JSON.stringify({ images: Array.from({ length: 10 }, () => word(LONG_WORD_CHARS - 100)) })
    const start = performance.now()
    expect(hasLongWord([line])).toBe(false)
    // A search that starts again at every character takes more than a second.
    expect(performance.now() - start).toBeLessThan(200)
  })
})
