import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent } from '@/test/utils'
import { NO_FRAMING, type Framing } from '@/api/framing'
import { FieldErrors } from '@/components/ui'
import { FramingFields } from './FramingFields'

function Harness({ onChange, onWrong = vi.fn() }: { onChange: (f: Framing) => void; onWrong?: (names: string[]) => void }) {
  const [framing, setFraming] = useState<Framing>(NO_FRAMING)
  return (
    <FieldErrors onChange={onWrong}>
      <FramingFields
        value={framing}
        onChange={(f) => {
          setFraming(f)
          onChange(f)
        }}
      />
    </FieldErrors>
  )
}

describe('FramingFields', () => {
  it('edits a Confluent schema id', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    fireEvent.change(screen.getByLabelText('Framing'), { target: { value: 'confluent' } })
    fireEvent.change(screen.getByLabelText('Schema id written when publishing'), { target: { value: '42' } })
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'confluent', schemaId: 42 }))
  })

  it.each(['1.5', '1e-1', '4294967296'])('refuses %s as a schema id', (text) => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('Framing'), { target: { value: 'confluent' } })
    onChange.mockClear()

    const field = screen.getByLabelText('Schema id written when publishing')
    fireEvent.change(field, { target: { value: text } })

    expect(field).toHaveValue(text)
    expect(field).toBeInvalid()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('takes custom bytes as hex and flags bad input', () => {
    const onChange = vi.fn()
    const onWrong = vi.fn()
    render(<Harness onChange={onChange} onWrong={onWrong} />)

    fireEvent.change(screen.getByLabelText('Framing'), { target: { value: 'custom' } })
    fireEvent.change(screen.getByLabelText('Prefix (hex)'), { target: { value: 'caf' } })
    expect(onWrong).toHaveBeenLastCalledWith(['Prefix (hex)'])
    expect(screen.getByText('Use pairs of hex digits.')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Prefix (hex)'), { target: { value: 'cafe' } })
    fireEvent.change(screen.getByLabelText('Suffix (hex)'), { target: { value: '0d0a' } })
    expect(onWrong).toHaveBeenLastCalledWith([])
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'custom', prefix: new Uint8Array([0xca, 0xfe]), suffix: new Uint8Array([0x0d, 0x0a]) }),
    )
  })
})
