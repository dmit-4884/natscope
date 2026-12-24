import { describe, expect, it } from 'vitest'
import { describeLineBreaks, editText, shownText } from './lineBreaks'

describe('editText', () => {
  it.each([
    ['one\r\ntwo\r\n', 'one\ntwo\nthree', 'one\r\ntwo\r\nthree'],
    ['one\r\ntwo', 'one\nand\ntwo', 'one\r\nand\r\ntwo'],
    ['a\r\nb\rc\nd', 'a\nb\nc!\nd', 'a\r\nb\rc!\nd'],
    ['a\r\nb\rc\nd', 'a\nc\nd', 'a\r\nc\nd'],
    ['a\r\n\r\n\r\nb', 'a\n\nb', 'a\r\n\r\nb'],
    ['a\r\nb', '', ''],
    ['\r\n', '\n\n', '\r\n\r\n'],
    ['a\rX\nb', 'a\n\nb', 'a\n\nb'],
    ['plain\ntext', 'plain\nother', 'plain\nother'],
  ])('turns %j shown as %j into %j', (text, shown, want) => {
    expect(editText(text, shown)).toBe(want)
    expect(shownText(want)).toBe(shown)
  })

  it('keeps every line break through a series of edits', () => {
    let text = 'a\r\nb\rc\nd'
    for (const shown of ['a\nb\nc\nde', 'a\nBb\nc\nde', 'a\nBb\n\nc\nde']) text = editText(text, shown)
    expect(text).toBe('a\r\nBb\r\r\nc\nde')
  })
})

describe('describeLineBreaks', () => {
  it('names what is unusual', () => {
    expect(describeLineBreaks('a\nb')).toBeNull()
    expect(describeLineBreaks('a\r\nb')).toContain('Windows line breaks (CRLF). They stay')
    expect(describeLineBreaks('a\nb\r\nc')).toContain('mixes Unix line breaks (LF) and Windows line breaks (CRLF)')
  })
})
