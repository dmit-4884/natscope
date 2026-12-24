import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@/test/utils'
import { DurationField } from './DurationField'
import { NumberField } from './NumberField'

function Limits() {
  const [limit, setLimit] = useState(120_000)
  const [age, setAge] = useState(3_600_000_000_000)
  return (
    <>
      <NumberField aria-label="Limit" value={limit} onChange={setLimit} />
      <DurationField aria-label="Age" value={age} onChange={setAge} />
      <button type="button" onClick={() => setLimit(7)}>
        Set outside
      </button>
      <output data-testid="values">{`${limit} ${age}`}</output>
    </>
  )
}

/** Types the text one character at a time, as a person does. */
function type(label: string, text: string) {
  const field = screen.getByLabelText(label)
  for (let length = 1; length <= text.length; length++) fireEvent.change(field, { target: { value: text.slice(0, length) } })
  return field
}
const values = () => screen.getByTestId('values').textContent

describe('NumberField', () => {
  it('keeps the value from before the typing while the text is wrong, whatever it began with', () => {
    render(<Limits />)
    const field = type('Limit', '1.000.000')
    expect(field).toHaveValue('1.000.000')
    expect(field).toBeInvalid()
    expect(values()).toMatch(/^120000 /)

    fireEvent.blur(field)
    expect(field).toHaveValue('1.000.000')
    expect(values()).toMatch(/^120000 /)

    type('Age', '1h30')
    expect(values()).toBe('120000 3600000000000')
  })

  it('takes the text once it is right, and goes back to it after the next mistake', () => {
    render(<Limits />)
    const field = type('Limit', '1e6')
    expect(values()).toMatch(/^1000000 /)
    fireEvent.blur(field)
    expect(field).toHaveValue('1000000')

    type('Limit', '5x')
    expect(values()).toMatch(/^1000000 /)

    fireEvent.click(screen.getByRole('button', { name: 'Set outside' }))
    expect(field).toHaveValue('7')
    type('Limit', '12.')
    expect(values()).toMatch(/^7 /)
  })
})
