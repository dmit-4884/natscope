import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@/test/utils'
import { HeadersEditor, type HeaderEntry } from './HeadersEditor'

function Harness({ initial }: { initial: HeaderEntry[] }) {
  const [headers, setHeaders] = useState(initial)
  return <HeadersEditor headers={headers} onChange={setHeaders} />
}

const nameOf = (row: number) => screen.getByLabelText(`Name of header ${row}`)
const valueOf = (row: number) => screen.getByLabelText(`Value of header ${row}`)

describe('HeadersEditor', () => {
  it('keeps the other half of a header, and the other headers, when one field changes', () => {
    render(<Harness initial={[{ key: 'X-One', value: '1' }, { key: 'X-Two', value: '2' }]} />)

    fireEvent.change(nameOf(1), { target: { value: 'X-First' } })
    expect(valueOf(1)).toHaveValue('1')
    fireEvent.change(valueOf(1), { target: { value: 'one' } })
    expect(nameOf(1)).toHaveValue('X-First')

    expect(nameOf(2)).toHaveValue('X-Two')
    expect(valueOf(2)).toHaveValue('2')
  })
})
