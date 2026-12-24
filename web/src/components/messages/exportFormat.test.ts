import { describe, expect, it } from 'vitest'
import type { Message } from '@/types/nats'
import { createExportSerializer, type ExportSerializeOptions } from './exportFormat'

function msg(seq: number, data: unknown, extra: Partial<Message> = {}): Message {
  return {
    sequence: seq,
    subject: `s.${seq}`,
    timestamp: 1000 + seq,
    data_base64: btoa(JSON.stringify(data)),
    data_size: 1,
    content_type: 'json',
    ...extra,
  }
}

const base: ExportSerializeOptions = { format: 'json', includeMetadata: true, includeHeaders: false, includeDecoded: true }

function run(options: ExportSerializeOptions, pages: Message[][]): string {
  const s = createExportSerializer(options)
  return s.begin() + pages.map((p) => s.chunk(p)).join('') + s.end()
}

describe('createExportSerializer', () => {
  const pages = [[msg(1, { a: 1 }), msg(2, { b: [1, 2] })], [msg(3, 'x')]]

  it('builds the same pretty JSON array whatever the paging', () => {
    const all = pages.flat()
    const expected = JSON.stringify(
      all.map((m) => ({ sequence: m.sequence, subject: m.subject, timestamp: new Date(m.timestamp).toISOString(), encoding: 'json', data: JSON.parse(atob(m.data_base64)) })),
      null,
      2,
    )
    expect(run(base, pages)).toBe(expected)
    expect(run(base, [all])).toBe(expected)
  })

  it('writes an empty JSON array as []', () => {
    expect(run(base, [])).toBe('[]')
  })

  it('writes one JSON object per line for ndjson, ending with a newline', () => {
    const out = run({ ...base, format: 'ndjson' }, pages)
    const lines = out.split('\n')
    expect(lines).toHaveLength(4)
    expect(lines[3]).toBe('')
    expect(JSON.parse(lines[0])).toMatchObject({ sequence: 1, data: { a: 1 } })
  })

  it('writes a csv header once, then a row per message, formula-safe', () => {
    const out = run({ ...base, format: 'csv' }, [[msg(1, 'x', { subject: '=cmd' })], [msg(2, 'y')]])
    const lines = out.split('\n').filter(Boolean)
    expect(lines[0]).toBe('sequence,subject,time_utc,encoding,data,decode_problems,raw_base64')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain(`'`)
  })

  it('says what the data is, so text, bytes and a JSON string cannot be mixed up', () => {
    const texts = [msg(1, 'aGVsbG8='), msg(2, 0, { data_base64: btoa('aGVsbG8=') }), msg(3, 0, { data_base64: btoa('\xff\xfe') })]
    const decoded = msg(4, 0, { decoded: { id: 7 }, decoded_type: 'shop.Order' })
    const rows = run({ ...base, format: 'ndjson' }, [[...texts, decoded]]).trim().split('\n').map((line) => JSON.parse(line))

    expect(rows.map(({ encoding, data }) => [encoding, data])).toEqual([
      ['json', 'aGVsbG8='],
      ['text', 'aGVsbG8='],
      ['base64', btoa('\xff\xfe')],
      ['protobuf', { id: 7 }],
    ])
    expect(rows[3].decoded_type).toBe('shop.Order')
  })

  const partial = msg(5, 0, {
    decoded: { id: 7 },
    decoded_type: 'shop.Order',
    data_base64: btoa('\x08\x07\xff'),
    decode_notes: {
      status: 'partial',
      validBytes: 3,
      issues: [
        { kind: 'invalid_value', path: 'due', number: 0, wireType: 'bytes', size: 0, detail: 'seconds out of range' },
        { kind: 'unknown_field', path: 'items[0]', number: 100, wireType: 'bytes', size: 7, detail: '' },
      ],
      issueCount: 3,
    },
  })

  it('puts the stored bytes and the reason next to a payload that decoded in part', () => {
    const problems = ['due: seconds out of range', 'items[0]: field 100 (bytes) is not in the schema', 'and 1 more']
    const expected = { encoding: 'protobuf', data: { id: 7 }, decode_problems: problems, raw_base64: btoa('\x08\x07\xff') }
    expect(JSON.parse(run({ ...base, format: 'ndjson' }, [[partial]]))).toMatchObject(expected)
    expect(JSON.parse(run({ ...base, format: 'ndjson', includeMetadata: false }, [[partial]]))).toEqual(expected)
    expect(run({ ...base, format: 'csv', includeMetadata: false }, [[partial]]).split('\n')[1]).toBe(
      `protobuf,"{""id"":7}",${problems.join('; ')},${btoa('\x08\x07\xff')}`,
    )
    expect(JSON.parse(run({ ...base, format: 'ndjson', includeDecoded: false }, [[partial]]))).not.toHaveProperty('decode_problems')
  })

  it('writes what did not decode at all as it is stored, with the reason', () => {
    const text = msg(6, 0, {
      data_base64: btoa('plain text'),
      decoded_type: 'shop.Order',
      decode_error: 'The payload is plain text and does not decode as shop.Order.',
      decode_notes: { status: 'mismatch', validBytes: 0, issues: [], issueCount: 0 },
    })
    expect(JSON.parse(run({ ...base, format: 'ndjson', includeMetadata: false }, [[text]]))).toEqual({
      encoding: 'text',
      data: 'plain text',
      decode_problems: ['The payload is plain text and does not decode as shop.Order.'],
    })
  })

  it('does not write an empty payload as a message of defaults', () => {
    const empty = msg(7, 0, { data_base64: '', data_size: 0, decoded: { id: '' }, decoded_type: 'shop.Order' })
    expect(JSON.parse(run({ ...base, format: 'ndjson' }, [[empty]]))).toMatchObject({ encoding: 'text', data: '' })
  })

  it('writes text to csv as it is and leaves a negative number a number', () => {
    const out = run({ ...base, format: 'csv', includeMetadata: false }, [[msg(1, 0, { data_base64: btoa('two, words') }), msg(2, -5)]])
    expect(out).toBe('encoding,data,decode_problems,raw_base64\ntext,"two, words",,\njson,-5,,\n')
  })

  it('marks the bytes among bare payloads', () => {
    const out = run({ ...base, format: 'ndjson', includeMetadata: false }, [[msg(1, { a: 1 }), msg(2, 0, { data_base64: btoa('\xff') })]])
    expect(out.trim().split('\n').map((line) => JSON.parse(line))).toEqual([{ a: 1 }, { encoding: 'base64', data: btoa('\xff') }])
  })

  it('includes headers only when asked', () => {
    const withHeaders = run({ ...base, format: 'ndjson', includeHeaders: true }, [[msg(1, 1, { headers: { k: ['v'], many: ['a', 'b'] } })]])
    expect(JSON.parse(withHeaders.trim())).toMatchObject({ headers: { k: 'v', many: ['a', 'b'] } })
    const without = run({ ...base, format: 'ndjson' }, [[msg(1, 1, { headers: { k: ['v'], many: ['a', 'b'] } })]])
    expect(JSON.parse(without.trim())).not.toHaveProperty('headers')
  })

  it('reports the mime type and extension of the format', () => {
    expect(createExportSerializer({ ...base, format: 'ndjson' })).toMatchObject({ mime: 'application/x-ndjson', extension: 'ndjson' })
    expect(createExportSerializer({ ...base, format: 'csv' })).toMatchObject({ mime: 'text/csv', extension: 'csv' })
    expect(createExportSerializer(base)).toMatchObject({ mime: 'application/json', extension: 'json' })
  })

  it('writes the headers without the metadata too, in every format', () => {
    const options = { ...base, includeMetadata: false, includeHeaders: true }
    const messages = [[msg(1, { a: 1 }, { headers: { 'X-Trace': ['t1'] } }), msg(2, { a: 2 })]]
    const expected = [
      { headers: { 'X-Trace': 't1' }, encoding: 'json', data: { a: 1 } },
      { encoding: 'json', data: { a: 2 } },
    ]
    expect(JSON.parse(run(options, messages))).toEqual(expected)
    expect(run({ ...options, format: 'ndjson' }, messages).trim().split('\n').map((line) => JSON.parse(line))).toEqual(expected)
    expect(run({ ...options, format: 'csv' }, messages).split('\n').slice(0, 2)).toEqual([
      'headers,encoding,data,decode_problems,raw_base64',
      '"{""X-Trace"":""t1""}",json,"{""a"":1}",,',
    ])
  })

  it('writes every digit of a sequence a number cannot hold', () => {
    const huge = [[msg(9007199254740992, 1, { exact_sequence: '9007199254740993', timestamp: 0 })]]
    expect(run(base, huge)).toContain('"sequence": 9007199254740993,')
    expect(run({ ...base, format: 'csv' }, huge)).toContain('\n9007199254740993,')
  })
})
