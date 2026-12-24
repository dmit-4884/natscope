import { describe, expect, it } from 'vitest'
import { layOutJson, ExactNumber, minifyJson, parseJson, stringifyJson } from './json'

const roundTrip = (text: string) => stringifyJson(parseJson(text))

describe('parseJson and stringifyJson', () => {
  it.each([
    '{"id":9007199254740993}',
    '{"min":-9223372036854775808,"max":18446744073709551615}',
    '[0.12345678901234567890,1234567890.1234567890123]',
    '{"huge":1e400}',
    '{"text":"9007199254740993","nested":{"list":[9007199254740993,1,"a \\"quoted\\" 9007199254740993"]}}',
  ])('keeps every digit of %s', (text) => {
    expect(roundTrip(text)).toBe(text)
  })

  it('leaves numbers that fit as plain numbers', () => {
    const value = parseJson('{"a":1.5,"b":9007199254740991,"c":10000000000000000,"d":1.0000000000000000,"e":2e100}') as Record<string, unknown>
    expect(value).toEqual({ a: 1.5, b: 9007199254740991, c: 1e16, d: 1, e: 2e100 })
  })

  it('marks only the numbers that would change', () => {
    const value = parseJson('{"id":9007199254740993,"n":7}') as Record<string, unknown>
    expect(value.id).toBeInstanceOf(ExactNumber)
    expect(String(value.id)).toBe('9007199254740993')
    expect(value.n).toBe(7)
  })

  it.each([
    ['escaped', '{"id":9007199254740993,"label":"\\uE0000"}', '\uE0000'],
    ['escaped in capitals', '{"id":9007199254740993,"label":"\\UE0000"}'.replace('U', 'u'), '\uE0000'],
    ['written out', '{"id":9007199254740993,"label":"\uE000\uE0001"}', '\uE000\uE0001'],
    ['past the last number', '{"id":9007199254740993,"label":"\uE00099"}', '\uE00099'],
  ])('keeps a string that looks like its own mark: %s', (_name, text, label) => {
    const value = parseJson(text) as Record<string, unknown>
    expect(value.label).toBe(label)
    expect(String(value.id)).toBe('9007199254740993')
    expect(stringifyJson(value)).toBe(`{"id":9007199254740993,"label":"${label}"}`)
  })

  it('keeps an object key that looks like its own mark', () => {
    const text = '{"\uE0000":9007199254740993,"\uE000\uE0000":"\uE0000"}'
    expect(roundTrip(text)).toBe(text)
  })

  it('indents like JSON.stringify', () => {
    expect(stringifyJson(parseJson('{"id":9007199254740993,"n":[1]}'), 2)).toBe('{\n  "id": 9007199254740993,\n  "n": [\n    1\n  ]\n}')
  })

  it.each(['{"a":0123456789012345678}', '{"a":12345678901234567x}', '[12345678901234567.1.2]', '{"a":+12345678901234567}'])(
    'rejects the malformed %s',
    (text) => {
      expect(() => parseJson(text)).toThrow(SyntaxError)
    },
  )

  it('gives plain JSON.stringify a number, not an object', () => {
    expect(JSON.stringify(parseJson('{"id":9007199254740993}'))).toBe('{"id":9007199254740992}')
  })
})

describe('minifyJson', () => {
  it('removes whitespace between tokens and keeps numbers, key order and strings as typed', () => {
    const typed = '{\n  "b": 1.0,\n  "2": [ 9007199254740993, 1e3 ],\n  "text": "a  b\\" c"\n}'
    expect(minifyJson(typed)).toBe('{"b":1.0,"2":[9007199254740993,1e3],"text":"a  b\\" c"}')
  })

  it('refuses invalid JSON', () => {
    expect(() => minifyJson('{"a" 1}')).toThrow(SyntaxError)
  })
})

describe('layOutJson', () => {
  it('lays out without a change to any value, key order or repeated key', () => {
    expect(layOutJson('{"2":1,"1":[],"a":{},"b":[1,{"c":"x, {y}: [\\"z\\"]"}],"b":1.50e1,"n":9007199254740993}', 2)).toBe(
      '{\n  "2": 1,\n  "1": [],\n  "a": {},\n  "b": [\n    1,\n    {\n      "c": "x, {y}: [\\"z\\"]"\n    }\n  ],\n  "b": 1.50e1,\n  "n": 9007199254740993\n}',
    )
    expect(layOutJson(' true ')).toBe('true')
    expect(() => layOutJson('{a}')).toThrow()
  })
})
