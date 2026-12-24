import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FieldErrors } from '@/components/ui'
import { ConfigField } from './ConfigField'
import { STREAM_FIELDS, type StreamFieldDef } from './streamFieldDefinitions'

const maxMsgSizeDef = STREAM_FIELDS.find((f) => f.key === 'max_msg_size')!

function Field({ def, initial, onChange }: { def: StreamFieldDef; initial: unknown; onChange: (v: unknown) => void }) {
  const [value, setValue] = useState<unknown>(initial)
  return (
    <ConfigField
      def={def}
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange(next)
      }}
      mode="create"
    />
  )
}

describe('typing a number into ConfigField', () => {
  const maxMsgsDef = STREAM_FIELDS.find((f) => f.key === 'max_msgs')!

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

  it.each(['1.5', '12abc', '99999999999999999999', '-7'])('keeps %s on screen with an error and the last value', (text) => {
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
  const maxAgeDef = STREAM_FIELDS.find((f) => f.key === 'max_age')!

  it('shows the stored nanoseconds as a readable duration', () => {
    render(<ConfigField def={maxAgeDef} value={3_600_000_000_000} onChange={vi.fn()} mode="create" />)

    expect(screen.getByLabelText('Max Age')).toHaveValue('1h')
  })

  it('turns typed durations into nanoseconds on the wire', () => {
    const onChange = vi.fn()
    render(<ConfigField def={maxAgeDef} value={0} onChange={onChange} mode="create" />)

    fireEvent.change(screen.getByLabelText('Max Age'), { target: { value: '7d' } })

    expect(onChange).toHaveBeenLastCalledWith(604_800_000_000_000)
  })

  it('flags text it cannot read, keeps the last good value and reports the field as invalid', () => {
    const onChange = vi.fn()
    const onWrong = vi.fn()
    render(
      <FieldErrors onChange={onWrong}>
        <ConfigField def={maxAgeDef} value={0} onChange={onChange} mode="create" />
      </FieldErrors>,
    )

    fireEvent.change(screen.getByLabelText('Max Age'), { target: { value: '3600000000000' } })

    expect(screen.getByText(/Add a unit/)).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
    expect(onWrong).toHaveBeenLastCalledWith(['Max Age'])
  })
})

describe('ConfigField — name and subjects', () => {
  const nameDef = STREAM_FIELDS.find((f) => f.key === 'name')!
  const subjectsDef = STREAM_FIELDS.find((f) => f.key === 'subjects')!

  it('shows an inline error for a stream name NATS would refuse', () => {
    render(<ConfigField def={nameDef} value="A3 bad name" onChange={vi.fn()} mode="create" />)

    expect(screen.getByText(/cannot contain spaces/)).toBeInTheDocument()
  })

  it('shows no error for a good name', () => {
    render(<ConfigField def={nameDef} value="ORDERS" onChange={vi.fn()} mode="create" />)

    expect(screen.queryByText(/cannot contain spaces/)).toBeNull()
  })

  it('shows an inline error under the subject with an empty part', () => {
    render(<ConfigField def={subjectsDef} value={['ok.>', 'a3..x']} onChange={vi.fn()} mode="create" />)

    expect(screen.getByText(/empty parts/)).toBeInTheDocument()
  })
})
