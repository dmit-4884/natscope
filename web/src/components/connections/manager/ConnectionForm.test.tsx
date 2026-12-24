import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { ConnectionForm } from './ConnectionForm'
import { emptyTls, noSecretsSet, type ConnectionFormData } from './connectionFormData'

const blank: ConnectionFormData = {
  name: 'prod',
  description: '',
  urls: ['nats://p:4222'],
  authMethod: 'none',
  username: '',
  password: '',
  token: '',
  nkeySeed: '',
  credentials: '',
  tls: { ...emptyTls },
  inboxPrefix: '',
  jetstreamDomain: '',
  jetstreamApiPrefix: '',
  readOnly: false,
  labelText: '',
  labelColor: 'gray',
  secretsSet: { ...noSecretsSet },
}

function Harness({ onChange }: { onChange: (v: ConnectionFormData) => void }) {
  const [value, setValue] = useState(blank)
  return (
    <ConnectionForm
      formId="form"
      value={value}
      onChange={(v) => {
        setValue(v)
        onChange(v)
      }}
      onCancel={vi.fn()}
      onTest={vi.fn()}
      isTesting={false}
    />
  )
}

describe('ConnectionForm environment', () => {
  it('sets a colored label and the read-only switch', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'PROD' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Red' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Read-only' }))

    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ labelText: 'PROD', labelColor: 'red', readOnly: true }))
    expect(screen.getByTestId('label-preview')).toHaveTextContent('PROD')
    expect(screen.getByLabelText('Label')).toHaveAttribute('maxLength', '16')
  })
})

describe('ConnectionForm label color', () => {
  it('is one tab stop whose arrow keys move the choice', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    expect(screen.getAllByRole('radio').filter((r) => r.tabIndex === 0).map((r) => r.getAttribute('aria-label'))).toEqual(['Gray'])

    fireEvent.keyDown(screen.getByRole('radio', { name: 'Gray' }), { key: 'ArrowRight' })
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ labelColor: 'blue' }))
    expect(screen.getByRole('radio', { name: 'Blue' })).toHaveFocus()

    fireEvent.keyDown(screen.getByRole('radio', { name: 'Blue' }), { key: 'ArrowLeft' })
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Gray' }), { key: 'ArrowLeft' })
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ labelColor: 'red' }))
  })
})

describe('ConnectionForm JetStream target', () => {
  it('edits the domain and the API prefix and shows their errors', () => {
    const onChange = vi.fn()
    const { rerender } = render(<Harness onChange={onChange} />)

    fireEvent.change(screen.getByLabelText('JetStream domain'), { target: { value: 'hub' } })
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ jetstreamDomain: 'hub' }))
    fireEvent.change(screen.getByLabelText('JetStream API prefix'), { target: { value: 'JS.A.API' } })
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ jetstreamApiPrefix: 'JS.A.API' }))

    rerender(
      <ConnectionForm
      formId="form"
        value={blank}
        onChange={vi.fn()}
        onCancel={vi.fn()}
        onTest={vi.fn()}
        isTesting={false}
        jetStreamErrors={{ prefix: 'Set a JetStream domain or an API prefix, not both' }}
      />,
    )
    expect(screen.getByText('Set a JetStream domain or an API prefix, not both')).toBeInTheDocument()
  })
})
