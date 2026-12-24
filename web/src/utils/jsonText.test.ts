import { describe, it, expect } from 'vitest'
import { formatJsonText, isJsonText, minifyJsonText, samePlace } from './jsonText'

describe('formatJsonText', () => {
  it('changes nothing but the spaces', () => {
    expect(formatJsonText('{"10":1,"2":2,"x":1,"x":2,"f":1.50,"e":1e3,"big":12345678901234567890}')).toBe(
      '{\n  "10": 1,\n  "2": 2,\n  "x": 1,\n  "x": 2,\n  "f": 1.50,\n  "e": 1e3,\n  "big": 12345678901234567890\n}',
    )
  })

  it('keeps helpers inside and outside of quotes', () => {
    expect(formatJsonText('{"id":"{{uuid}}","n":{{unix}},"a":[{{$unix}},"x {{date}}"]}')).toBe(
      '{\n  "id": "{{uuid}}",\n  "n": {{unix}},\n  "a": [\n    {{$unix}},\n    "x {{date}}"\n  ]\n}',
    )
  })

  it('leaves strings alone and writes empty parts in one piece', () => {
    expect(formatJsonText('{"s":"a,  b:{ [\\" ","o":{ },"l":[ ]}')).toBe('{\n  "s": "a,  b:{ [\\" ",\n  "o": {},\n  "l": []\n}')
    expect(formatJsonText(' "text" ')).toBe('"text"')
  })

  it('writes what JSON.stringify writes for plain data', () => {
    const data = { a: [1, [2, { b: null }], []], c: { d: true, e: 'ü "q" \\ \n' }, f: -1.5 }
    expect(formatJsonText(JSON.stringify(data))).toBe(JSON.stringify(data, null, 2))
    expect(minifyJsonText(JSON.stringify(data, null, 4))).toBe(JSON.stringify(data))
  })

  it.each(['', '{', '{"a":}', '{"a" 1}', 'Date: {{date}}', '{a:1}', '[1,]'])('refuses %j', (text) => {
    expect(formatJsonText(text)).toBeNull()
    expect(minifyJsonText(text)).toBeNull()
    expect(isJsonText(text)).toBe(false)
  })
})

describe('samePlace', () => {
  it('stays behind the character the cursor stood behind', () => {
    const before = '{"id":"a b","qty":1}'
    const after = formatJsonText(before)!
    const at = before.indexOf('1}') + 1
    expect(after[samePlace(before, at, after) - 1]).toBe('1')
    expect(samePlace(before, 0, after)).toBe(0)
    expect(samePlace(before, before.length, after)).toBe(after.length)
  })
})
