import { describe, it, expect } from 'vitest'
import { encodeBytesToBase64 } from '@/utils/base64'
import { buildResendDraft } from './resend'

// resolvePattern stub: matches by token count (real one uses NATS wildcards).
const patterns = ['e2e.publish.*.*', 'e2e.plain']
const resolve = (subject: string): string => {
  const tokens = subject.split('.')
  return patterns.find((p) => p.split('.').length === tokens.length && p.split('.')[1] === tokens[1]) ?? subject
}

const b64 = (s: string) => encodeBytesToBase64(new TextEncoder().encode(s))

describe('buildResendDraft', () => {
  it('extracts wildcard values from the concrete subject', () => {
    const d = buildResendDraft({ subject: 'e2e.publish.eu.created', dataBase64: b64('{}') }, resolve)
    expect(d.pattern).toBe('e2e.publish.*.*')
    expect(d.wildcards).toEqual(['eu', 'created'])
  })

  it('returns no wildcards for a literal subject pattern', () => {
    const d = buildResendDraft({ subject: 'e2e.plain', dataBase64: b64('{}') }, resolve)
    expect(d.pattern).toBe('e2e.plain')
    expect(d.wildcards).toEqual([])
  })

  it('prefers a decoded object, pretty-printed', () => {
    const d = buildResendDraft({ subject: 'e2e.plain', dataBase64: 'CAE=', decoded: { a: 1, b: 'x' } }, resolve)
    expect(d.messageJson).toBe('{\n  "a": 1,\n  "b": "x"\n}')
  })

  it('falls back to parsing raw base64 JSON', () => {
    const d = buildResendDraft({ subject: 'e2e.plain', dataBase64: b64('{"n":2}') }, resolve)
    expect(d.messageJson).toBe('{\n  "n": 2\n}')
  })

  it('keeps non-JSON raw payloads verbatim', () => {
    const d = buildResendDraft({ subject: 'e2e.plain', dataBase64: b64('hello world') }, resolve)
    expect(d.messageJson).toBe('hello world')
  })

  it.each([true, false, null, 0, 'text'])('edits a decoded %j, which is a whole message of a wrapper type', (decoded) => {
    expect(buildResendDraft({ subject: 'e2e.plain', dataBase64: 'CAE=', decoded }, resolve).messageJson).toBe(JSON.stringify(decoded))
  })

  it('keeps the stored bytes next to the text, and the text faithful to them', () => {
    const text = '{"2":1,"1":9007199254740993,"a":1,"a":2}'
    const d = buildResendDraft({ subject: 'e2e.plain', dataBase64: b64(text) }, resolve)
    expect(d.messageJson).toBe('{\n  "2": 1,\n  "1": 9007199254740993,\n  "a": 1,\n  "a": 2\n}')
    expect(d.original).toEqual({ dataBase64: b64(text), text: d.messageJson })
  })

  it('names what an edited payload would lack', () => {
    const issue = { kind: 'unknown_field' as const, path: '', number: 100, wireType: 'bytes' as const, size: 7, detail: '' }
    const decodeNotes = { status: 'partial' as const, validBytes: 9, issues: [issue], issueCount: 1 }
    const message = { subject: 'e2e.plain', dataBase64: 'CAE=', decoded: { a: 1 } }
    expect(buildResendDraft({ ...message, decodeNotes }, resolve).original?.loss).toBe('it holds 1 field the schema does not know')
    expect(buildResendDraft({ ...message, decodedAuto: true }, resolve).original?.loss).toMatch(/type was detected/)
    expect(buildResendDraft(message, resolve).original?.loss).toBeUndefined()
  })

  it.each([
    ['payload', { dataBase64: b64('{"a":"{{uuid}}"}') }],
    ['header', { headers: { 'X-Template': ['{{uuid}}'] } }],
  ])('takes the braces in the %s of a stored message for a part of it', (_where, change) => {
    expect(buildResendDraft({ subject: 'e2e.plain', dataBase64: b64('{}'), ...change }, resolve).literal).toEqual(['{{uuid}}'])
    expect(buildResendDraft({ subject: 'e2e.plain', dataBase64: b64('{}') }, resolve).literal).toEqual([])
  })

  it('keeps every value of the headers and names the ones NATS acts on, which it leaves out', () => {
    const d = buildResendDraft(
      {
        subject: 'e2e.plain',
        dataBase64: b64('{}'),
        headers: { 'X-Trace': ['abc'], 'X-Multi': ['one', 'two'], 'Nats-Msg-Id': ['dedup-1'], 'nats-sequence': ['9'] },
      },
      resolve,
    )
    expect(d.headers).toEqual([
      { key: 'X-Trace', value: 'abc' },
      { key: 'X-Multi', value: 'one' },
      { key: 'X-Multi', value: 'two' },
    ])
    expect(d.leftOut).toEqual(['Nats-Msg-Id', 'nats-sequence'])
  })

  it('returns empty headers when the message has none', () => {
    const d = buildResendDraft({ subject: 'e2e.plain', dataBase64: b64('{}') }, resolve)
    expect(d.headers).toEqual([])
  })

  it('preserves valid UTF-8 multibyte payloads (no replacement chars)', () => {
    const d = buildResendDraft({ subject: 'e2e.plain', dataBase64: b64('héllo →') }, resolve)
    expect(d.messageJson).toBe('héllo →')
  })

  it('has no text for a binary payload, only its bytes', () => {
    // Invalid UTF-8 must be rejected, not turned into U+FFFD chars that corrupt
    // resend.
    const binaryB64 = btoa(String.fromCharCode(0xff, 0xfe, 0x00, 0x80))
    const d = buildResendDraft({ subject: 'e2e.plain', dataBase64: binaryB64 }, resolve)
    expect(d.original).toEqual({ dataBase64: binaryB64, text: '' })
    expect(d.messageJson).toBe('')
    // wildcards/headers still resolve normally so the caller can warn cleanly.
    expect(d.pattern).toBe('e2e.plain')
  })

  it('prefers the decoded object even when raw bytes are binary', () => {
    const binaryB64 = btoa(String.fromCharCode(0xff, 0xfe))
    const d = buildResendDraft(
      { subject: 'e2e.plain', dataBase64: binaryB64, decoded: { ok: true } },
      resolve,
    )
    expect(d.messageJson).toBe('{\n  "ok": true\n}')
  })
})
