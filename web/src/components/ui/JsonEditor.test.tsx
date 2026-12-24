import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { fireEvent, render, screen } from '@/test/utils'
import { JsonEditor } from './JsonEditor'

interface Config {
  name: string
  mode?: 'a' | 'b'
  limit?: number
}
const schema: z.ZodType<Config> = z.strictObject({ name: z.string(), mode: z.enum(['a', 'b']).optional(), limit: z.number().optional() })

const onError = vi.fn()

function Harness({ locked }: { locked?: boolean }) {
  const [value, setValue] = useState<Config>({ name: 'orders', limit: 1 })
  return (
    <>
      <JsonEditor
        value={value}
        onChange={setValue}
        schema={schema}
        onError={onError}
        immutableFields={['name']}
        originalValue={locked ? value : undefined}
      />
      <output data-testid="value">{JSON.stringify(value)}</output>
      <button type="button" onClick={() => setValue({ name: 'orders', limit: 7 })}>
        Set outside
      </button>
    </>
  )
}

const editor = () => screen.getByLabelText<HTMLTextAreaElement>('Configuration as JSON')
const type = (text: string) => fireEvent.input(editor(), { target: { value: text } })

describe('JsonEditor', () => {
  it('reports every kind of wrong text and clears the report once it is right', () => {
    render(<Harness />)

    type('{"name": "x"')
    expect(onError).toHaveBeenLastCalledWith(expect.stringMatching(/^JSON Error/))
    type('{"name": "x", "limt": 2}')
    expect(onError).toHaveBeenLastCalledWith('Unknown field "limt"')
    type('{"name": "x", "mode": "c"}')
    expect(onError).toHaveBeenLastCalledWith('"mode" must be one of: a, b')
    type('{"name": "x", "limit": "2"}')
    expect(onError).toHaveBeenLastCalledWith('"limit" must be a number')
    expect(screen.getByTestId('value')).toHaveTextContent('"orders"')

    type('{"name": "x", "limit": 2}')
    expect(onError).toHaveBeenLastCalledWith(null)
    expect(screen.getByTestId('value')).toHaveTextContent('{"name":"x","limit":2}')
  })

  it('takes a value set outside and drops the broken text', () => {
    render(<Harness />)
    type('{oops')
    fireEvent.click(screen.getByRole('button', { name: 'Set outside' }))

    expect(JSON.parse(editor().value)).toEqual({ name: 'orders', limit: 7 })
    expect(onError).toHaveBeenLastCalledWith(null)
  })

  it('names a locked field typed into the editable text and keeps its value otherwise', () => {
    render(<Harness locked />)
    expect(JSON.parse(editor().value)).toEqual({ limit: 1 })

    type('{"name": "renamed"}')
    expect(onError).toHaveBeenLastCalledWith('"name" cannot be changed here')
    type('{"limit": 3}')
    expect(screen.getByTestId('value')).toHaveTextContent('{"name":"orders","limit":3}')
  })

  it('hands out the text while it is wrong, and shows it again next time', () => {
    const onBrokenText = vi.fn()
    const value: Config = { name: 'orders', limit: 1 }
    const show = (brokenText: string | null) => (
      <JsonEditor value={value} onChange={vi.fn()} schema={schema} onError={onError} brokenText={brokenText} onBrokenText={onBrokenText} />
    )
    const { unmount } = render(show(null))
    type('{"name": "orders", "limit": 1.000.000}')
    expect(onBrokenText).toHaveBeenLastCalledWith('{"name": "orders", "limit": 1.000.000}')
    unmount()

    render(show('{"name": "orders", "limit": 1.000.000}'))
    expect(editor()).toHaveValue('{"name": "orders", "limit": 1.000.000}')
    expect(onError).toHaveBeenLastCalledWith(expect.stringMatching(/^JSON Error/))

    type('{"name": "orders", "limit": 1000000}')
    expect(onBrokenText).toHaveBeenLastCalledWith(null)
  })
})
