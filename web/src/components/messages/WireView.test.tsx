import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@/test/utils'
import type { WireField } from '@/api/decode'
import type { DecodeIssue, DecodeNotes } from '@/types/decode'
import { WireView } from './WireView'
import { DecodeNotices } from './DecodeNotices'

const hoisted = vi.hoisted(() => ({ decodeWire: vi.fn() }))

vi.mock('@/api/decode', () => hoisted)

const field = (overrides: Partial<WireField>): WireField => ({
  number: 1,
  wireType: 'varint',
  offset: 0,
  length: 2,
  varint: 0n,
  fixed: 0n,
  bytes: new Uint8Array(),
  text: '',
  message: [],
  ...overrides,
})

describe('WireView', () => {
  it('shows every reading of a field and nests parsed messages', async () => {
    hoisted.decodeWire.mockResolvedValue({
      validBytes: 30,
      fields: [
        field({ number: 1, varint: 3n }),
        field({ number: 2, wireType: 'bytes', offset: 2, bytes: new TextEncoder().encode('hello'), text: 'hello' }),
        field({ number: 3, wireType: 'fixed32', offset: 9, fixed: 0x3f800000n }),
        field({
          number: 4,
          wireType: 'bytes',
          offset: 14,
          bytes: new Uint8Array([8, 7]),
          message: [field({ number: 1, offset: 16, varint: 7n })],
        }),
        field({ number: 5, wireType: 'bytes', offset: 18, bytes: new Uint8Array([0xff, 0x00]) }),
      ],
    })

    render(<WireView dataBase64="AAAA" totalBytes={30} />)

    const rows = await screen.findAllByTestId('wire-field')
    expect(rows).toHaveLength(6)
    expect(rows[0]).toHaveTextContent('#1varint3 · sint -2@0')
    expect(rows[1]).toHaveTextContent('"hello" (5 B)')
    expect(rows[2]).toHaveTextContent('1065353216 · int32 1065353216 · float 1')
    expect(rows[3]).toHaveTextContent('(message, 1 field, 2 B)')
    expect(rows[5]).toHaveTextContent('ff 00 (2 B)')

    fireEvent.click(screen.getByRole('button', { name: 'Collapse field 4' }))
    expect(screen.getAllByTestId('wire-field')).toHaveLength(5)
  })

  it('says where reading stopped', async () => {
    hoisted.decodeWire.mockResolvedValue({ validBytes: 3, error: 'field 3 at byte 3: unexpected EOF', fields: [field({ varint: 150n })] })
    render(<WireView dataBase64="AAAA" totalBytes={5} />)
    expect(await screen.findByText('Stopped after 3 B of 5 B')).toBeInTheDocument()
    expect(screen.getByText('field 3 at byte 3: unexpected EOF')).toBeInTheDocument()
  })
})

describe('DecodeNotices', () => {
  const issue = (over: Partial<DecodeIssue>): DecodeIssue => ({ kind: 'unknown_field', path: '', number: 15, wireType: 'varint', size: 2, detail: '', ...over })
  const show = (notes: Partial<DecodeNotes>, props: { totalBytes?: number; error?: string } = {}) =>
    render(
      <DecodeNotices
        notes={{ status: 'partial', validBytes: 10, issues: [], issueCount: notes.issues?.length ?? 0, ...notes }}
        messageType="shop.Order"
        totalBytes={10}
        {...props}
      />,
    )

  it('says where a payload stops decoding', () => {
    show({ validBytes: 7 }, { error: 'unexpected EOF' })
    expect(screen.getByTestId('decode-partial')).toHaveTextContent('Decoded the first 7 B of 10 B')
    expect(screen.getByTestId('decode-partial')).toHaveTextContent('unexpected EOF')
  })

  it('names each value that did not decode, by what is wrong with it', () => {
    show({
      issues: [
        issue({}),
        issue({ path: 'items[0]', number: 4, wireType: 'bytes' }),
        issue({ kind: 'wrong_type', path: 'id', detail: 'field 1 is written as bytes, which does not fit int64 of the schema' }),
        issue({ kind: 'invalid_value', path: 'due', detail: 'seconds out of range 1790000000000' }),
        issue({ kind: 'unresolved_any', path: 'body', detail: 'the type "other.v1.Gone" is not in the schemas' }),
      ],
      issueCount: 57,
    })
    expect(screen.getByTestId('decode-unknown')).toHaveTextContent('2 fields not in the schema')
    expect(screen.getByTestId('decode-unknown')).toHaveTextContent('#4 (bytes) in items[0]')
    expect(screen.getByTestId('decode-wrong-type')).toHaveTextContent('id: field 1 is written as bytes')
    expect(screen.getByTestId('decode-invalid')).toHaveTextContent('due: seconds out of range')
    expect(screen.getByTestId('decode-unresolved')).toHaveTextContent('body: the type "other.v1.Gone"')
    expect(screen.getByText('52 more values did not decode either.')).toBeInTheDocument()
    expect(screen.queryByTestId('decode-partial')).toBeNull()
  })

  it('tells an empty payload from a message of defaults', () => {
    show({ status: 'complete', validBytes: 0 }, { totalBytes: 0 })
    expect(screen.getByTestId('decode-empty')).toHaveTextContent('The payload is empty')
  })

  it('stays quiet for a clean decode', () => {
    const { container } = show({ status: 'complete' })
    expect(container.querySelector('[data-testid]')).toBeNull()
  })
})
