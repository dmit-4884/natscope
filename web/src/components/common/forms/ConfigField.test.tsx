import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FieldErrors } from '@/components/ui'
import { STREAM_FIELDS } from '@/components/streams/config/streamFields'
import type { StreamConfig } from '@/types/nats'
import { ConfigField } from './ConfigField'
import type { FieldDef } from './fields'

const maxMsgSizeDef = STREAM_FIELDS.max_msg_size

function Field({ def, initial, onChange }: { def: FieldDef<StreamConfig>; initial: unknown; onChange: (v: unknown) => void }) {
  const [value, setValue] = useState<unknown>(initial)
  return (
    <ConfigField
      def={def}
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange(next)
      }}
      isNew
    />
  )
}

describe('typing a number into ConfigField', () => {
  const maxMsgsDef = STREAM_FIELDS.max_msgs

  it('can be cleared with backspace and retyped', async () => {
    const onChange = vi.fn()
    render(<Field def={maxMsgsDef} initial={-1} onChange={onChange} />)
    const input = screen.getByLabelText('Max Messages')

    await userEvent.click(input)
    await userEvent.keyboard('{Backspace}{Backspace}{Backspace}500')

    expect(input).toHaveValue('500')
    expect(onChange).toHaveBeenLastCalledWith(500)
  })

  it('goes back to the default when it is left empty', async () => {
    const onChange = vi.fn()
    render(<Field def={maxMsgsDef} initial={-1} onChange={onChange} />)
    const input = screen.getByLabelText('Max Messages')

    await userEvent.clear(input)
    expect(input).toHaveValue('')
    await userEvent.tab()

    expect(input).toHaveValue('-1')
    expect(onChange).toHaveBeenLastCalledWith(-1)
  })

  it.each([
    ['1e6', 1_000_000],
    ['1,000,000', 1_000_000],
    ['9007199254740993', 9007199254740993n],
  ])('reads %s in full and shows the number on leaving the field', async (text, value) => {
    const onChange = vi.fn()
    render(<Field def={maxMsgsDef} initial={-1} onChange={onChange} />)
    const input = screen.getByLabelText('Max Messages')

    fireEvent.change(input, { target: { value: text } })
    expect(input).toHaveValue(text)
    fireEvent.blur(input)

    expect(input).toHaveValue(String(value))
    expect(onChange).toHaveBeenLastCalledWith(value)
  })

  it.each(['1.5', '12abc', '99999999999999999999', '-7', '0'])('keeps %s on screen with an error and the last value', (text) => {
    const onChange = vi.fn()
    const onWrong = vi.fn()
    render(
      <FieldErrors onChange={onWrong}>
        <Field def={maxMsgsDef} initial={-1} onChange={onChange} />
      </FieldErrors>,
    )
    const input = screen.getByLabelText('Max Messages')

    fireEvent.change(input, { target: { value: text } })
    fireEvent.blur(input)

    expect(input).toHaveValue(text)
    expect(input).toBeInvalid()
    expect(onChange).not.toHaveBeenCalled()
    expect(onWrong).toHaveBeenLastCalledWith(['Max Messages'])
  })

  it('refuses what does not fit into a 32-bit setting', () => {
    const onChange = vi.fn()
    render(<Field def={maxMsgSizeDef} initial={-1} onChange={onChange} />)

    fireEvent.change(screen.getByLabelText('Max Message Size'), { target: { value: '3000000000' } })

    expect(screen.getByText('Enter 2,147,483,647 or less')).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('ConfigField — durations', () => {
  const maxAgeDef = STREAM_FIELDS.max_age

  it('shows the stored nanoseconds as a readable duration', () => {
    render(<ConfigField def={maxAgeDef} value={3_600_000_000_000} onChange={vi.fn()} isNew />)

    expect(screen.getByLabelText('Max Age')).toHaveValue('1h')
  })

  it('turns typed durations into nanoseconds on the wire', () => {
    const onChange = vi.fn()
    render(<ConfigField def={maxAgeDef} value={0} onChange={onChange} isNew />)

    fireEvent.change(screen.getByLabelText('Max Age'), { target: { value: '7d' } })

    expect(onChange).toHaveBeenLastCalledWith(604_800_000_000_000)
  })

  it('flags text it cannot read, keeps the last good value and reports the field as invalid', () => {
    const onChange = vi.fn()
    const onWrong = vi.fn()
    render(
      <FieldErrors onChange={onWrong}>
        <ConfigField def={maxAgeDef} value={0} onChange={onChange} isNew />
      </FieldErrors>,
    )

    fireEvent.change(screen.getByLabelText('Max Age'), { target: { value: '3600000000000' } })

    expect(screen.getByText(/Add a unit/)).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
    expect(onWrong).toHaveBeenLastCalledWith(['Max Age'])
  })
})

describe('ConfigField — name and subjects', () => {
  const nameDef = STREAM_FIELDS.name
  const subjectsDef = STREAM_FIELDS.subjects

  it('shows what is wrong with the value under the field', () => {
    render(<ConfigField def={nameDef} value="A3 bad name" onChange={vi.fn()} isNew error="A name cannot contain spaces." />)

    expect(screen.getByText(/cannot contain spaces/)).toBeInTheDocument()
  })

  it('shows no error for a good name', () => {
    render(<ConfigField def={nameDef} value="ORDERS" onChange={vi.fn()} isNew />)

    expect(screen.queryByText(/cannot contain spaces/)).toBeNull()
  })

  it('gives each subject of a pasted list a field of its own', () => {
    const onChange = vi.fn()
    render(<ConfigField def={subjectsDef} value={['']} onChange={onChange} isNew />)
    fireEvent.paste(screen.getByLabelText('Subject 1'), { clipboardData: { getData: () => 'a.>, b.>\nc' } })
    expect(onChange).toHaveBeenLastCalledWith(['a.>', 'b.>', 'c'])
  })

  it('says that a typed list belongs into several fields', () => {
    render(<ConfigField def={subjectsDef} value={['x1.a,y1.b']} onChange={vi.fn()} isNew />)
    expect(screen.getByText(/one subject per field/)).toBeInTheDocument()
  })

  it('shows an inline error under the subject with an empty part', () => {
    render(<ConfigField def={subjectsDef} value={['ok.>', 'a3..x']} onChange={vi.fn()} isNew />)

    expect(screen.getByText(/empty parts/)).toBeInTheDocument()
  })
})
