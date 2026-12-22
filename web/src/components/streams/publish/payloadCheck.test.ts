import { describe, expect, it } from 'vitest'
import { jsonSyntaxError } from '@/utils/helpers'
import { checkPayload } from './payloadCheck'

const check = (text: string, encodedAs?: string) => checkPayload(text, jsonSyntaxError(text), encodedAs)

describe('checkPayload', () => {
  it.each(['{"a":1}', '42', '"text"'])('says nothing about the JSON %s', (text) => {
    expect(check(text)).toEqual({ error: null, note: null })
  })

  it.each(['plain text', '   ', ''])('lets %j through and says how it is sent', (text) => {
    expect(check(text)).toMatchObject({ error: null, note: { warning: false } })
  })

  it('warns about text that starts like JSON and is broken', () => {
    const { error, note } = check('{"a":1,')
    expect(error).toBeNull()
    expect(note).toMatchObject({ warning: true, text: expect.stringMatching(/^Not valid JSON .* plain text/) })
  })

  it('wants JSON for a payload that is encoded as Protobuf', () => {
    expect(check('', 'shop.Order').error).toMatch(/use \{\}/)
    expect(check('plain', 'shop.Order').error).not.toBeNull()
    expect(check('{}', 'shop.Order').error).toBeNull()
  })
})
