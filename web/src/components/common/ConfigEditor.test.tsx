import { describe, expect, it } from 'vitest'
import { useState } from 'react'
import { fireEvent, render, screen } from '@/test/utils'
import type { EditorMode } from '@/stores/drafts/editorDrafts'
import type { StreamCreateRequest } from '@/types/management'
import { NumberField } from '@/components/ui'
import { streamConfigSchema } from './forms/configSchemas'
import { ConfigEditor, EditorModeTabs } from './ConfigEditor'
import { useEditorErrors } from './useEditorErrors'

function Harness() {
  const [mode, setMode] = useState<EditorMode>('form')
  const [value, setValue] = useState<StreamCreateRequest>({ name: 'S', num_replicas: 3, max_age: 604_800_000_000_000 })
  const errors = useEditorErrors()
  return (
    <>
      <EditorModeTabs idPrefix="test" mode={mode} onChange={setMode} errors={errors} />
      <p data-testid="reason">{errors.reason}</p>
      <output data-testid="replicas">{value.num_replicas}</output>
      <ConfigEditor mode={mode} value={value} onChange={setValue} schema={streamConfigSchema} errors={errors}>
        <NumberField aria-label="Replicas" value={value.num_replicas ?? 1} onChange={(n) => setValue({ ...value, num_replicas: n })} />
      </ConfigEditor>
    </>
  )
}

const tab = (name: string) => screen.getByRole('tab', { name })
const json = () => screen.getByLabelText<HTMLTextAreaElement>('Configuration as JSON')

describe('ConfigEditor', () => {
  it('keeps the JSON view open while its text holds a mistake', () => {
    render(<Harness />)
    fireEvent.click(tab('JSON View'))
    expect(json().value).toContain('"max_age": "7d"')

    fireEvent.input(json(), { target: { value: '{"name": "S", "num_replicas": 1, "duplicate_window": "often"}' } })
    expect(tab('Form View')).toBeDisabled()
    expect(screen.getByTestId('reason')).toHaveTextContent('Fix the JSON first.')

    fireEvent.input(json(), { target: { value: '{"name": "S", "num_replicas": 1, "duplicate_window": "10m"}' } })
    fireEvent.click(tab('Form View'))
    expect(screen.getByLabelText('Replicas')).toHaveValue('1')
  })

  it('keeps the form open while a field is wrong', () => {
    render(<Harness />)
    fireEvent.change(screen.getByLabelText('Replicas'), { target: { value: '1.5' } })

    expect(tab('JSON View')).toBeDisabled()
    expect(screen.getByTestId('reason')).toHaveTextContent('Fix the value of Replicas first.')
    expect(screen.getByTestId('replicas')).toHaveTextContent('3')
  })

  it('refuses a number that does not fit and keeps a 64-bit one', () => {
    render(<Harness />)
    fireEvent.click(tab('JSON View'))

    fireEvent.input(json(), { target: { value: '{"name": "S", "max_msgs": 99999999999999999999}' } })
    expect(screen.getByRole('alert')).toHaveTextContent('"max_msgs" must be from')

    fireEvent.input(json(), { target: { value: '{"name": "S", "max_msgs": 9007199254740993}' } })
    fireEvent.click(screen.getByRole('button', { name: 'Format JSON' }))
    expect(json().value).toContain('"max_msgs": 9007199254740993')
  })
})
