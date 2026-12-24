import { describe, it, expect, vi } from 'vitest'
import { useState, type ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { render as renderWithClient, screen, fireEvent } from '@/test/utils'
import type { ConsumerInfo } from '@/types/nats'
import { ConsumerConfirmDialog, type ConsumerConfirmAction } from './ConsumerConfirmDialog'

const render = (ui: ReactElement) => renderWithClient(<MemoryRouter>{ui}</MemoryRouter>)

const consumer = { name: 'orders-worker' } as ConsumerInfo

const MINUTE = 60_000_000_000

/** The dialog with the action it edits. */
function Dialog({ initial, onChange }: { initial: ConsumerConfirmAction; onChange?: (action: ConsumerConfirmAction) => void }) {
  const [action, setAction] = useState(initial)
  const change = (next: ConsumerConfirmAction) => {
    setAction(next)
    onChange?.(next)
  }
  return <ConsumerConfirmDialog action={action} onChange={change} onCancel={vi.fn()} onConfirm={vi.fn()} onDontAskAgain={vi.fn()} />
}

describe('ConsumerConfirmDialog, pause', () => {
  it('offers five minutes and takes another duration', () => {
    const onChange = vi.fn()
    render(<Dialog initial={{ type: 'pause', consumer }} onChange={onChange} />)
    const input = screen.getByLabelText('Pause for')
    expect(input).toHaveValue('5m')

    fireEvent.change(input, { target: { value: '1h30m' } })

    expect(onChange).toHaveBeenLastCalledWith({ type: 'pause', consumer, pauseNs: 90 * MINUTE })
    expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled()
  })

  it.each(['', '0', '-5m', '10', '30s', '400d'])('does not pause for %j', (text) => {
    const onChange = vi.fn()
    render(<Dialog initial={{ type: 'pause', consumer }} onChange={onChange} />)

    fireEvent.change(screen.getByLabelText('Pause for'), { target: { value: text } })

    expect(screen.getByLabelText('Pause for')).toBeInvalid()
    expect(screen.getByRole('button', { name: 'Pause' })).toBeDisabled()
    expect(onChange).not.toHaveBeenCalled()
  })
})

function resetAction(resetSequence: number | undefined, deliverPolicy = 'all'): ConsumerConfirmAction {
  return {
    type: 'reset',
    consumer: { name: 'orders-worker', config: { deliver_policy: deliverPolicy } } as ConsumerInfo,
    resetSequence,
  }
}

describe('ConsumerConfirmDialog, reset', () => {
  it('allows a reset without a sequence', () => {
    render(
      <ConsumerConfirmDialog action={resetAction(undefined)} onChange={vi.fn()} onCancel={vi.fn()} onConfirm={vi.fn()} onDontAskAgain={vi.fn()} />,
    )

    expect(screen.getByRole('heading', { name: 'Reset Consumer' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reset' })).not.toBeDisabled()
  })

  it.each(['0', 'abc', '-3', '1.5'])('rejects %s as a sequence', (value) => {
    render(<Dialog initial={resetAction(undefined)} />)

    fireEvent.change(screen.getByLabelText('Start from stream sequence (optional)'), { target: { value } })

    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled()
    expect(screen.getByLabelText('Start from stream sequence (optional)')).toBeInvalid()
  })

  it('reports the typed sequence', () => {
    const onChange = vi.fn()
    render(<Dialog initial={resetAction(undefined)} onChange={onChange} />)

    fireEvent.change(screen.getByLabelText('Start from stream sequence (optional)'), { target: { value: '1,042' } })

    expect(onChange).toHaveBeenCalledWith(resetAction(1042))
    expect(screen.getByRole('button', { name: 'Reset' })).toBeEnabled()
  })

  it('disables the sequence for a deliver policy the server cannot rewind', () => {
    render(
      <ConsumerConfirmDialog action={resetAction(undefined, 'last')} onChange={vi.fn()} onCancel={vi.fn()} onConfirm={vi.fn()} onDontAskAgain={vi.fn()} />,
    )

    expect(screen.getByLabelText('Start from stream sequence (optional)')).toBeDisabled()
    expect(
      screen.getByText('Only consumers delivering all messages, or from a start sequence or time, can reset to a sequence.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reset' })).not.toBeDisabled()
  })
})

describe('ConsumerConfirmDialog, delete', () => {
  const position = (overrides: Partial<ConsumerInfo>) =>
    ({ name: 'orders-worker', num_pending: 0, num_ack_pending: 0, ...overrides }) as ConsumerInfo
  const ask = (target: ConsumerInfo, retention?: string) => {
    const onDontAskAgain = vi.fn()
    render(
      <ConsumerConfirmDialog
        action={{ type: 'delete', consumer: target }}
        retention={retention}
        onChange={vi.fn()}
        onCancel={vi.fn()}
        onConfirm={vi.fn().mockResolvedValue(undefined)}
        onDontAskAgain={onDontAskAgain}
      />,
    )
    return onDontAskAgain
  }

  it('says what goes with the consumer and what a new one does', () => {
    ask(position({ num_pending: 1200, num_ack_pending: 1, delivered: { consumer_seq: 40, stream_seq: 55 } }), 'limits')

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('it has delivered up to message #55')
    expect(dialog).toHaveTextContent('1,200 messages have not been delivered yet. 1 message waits for an ack.')
    expect(dialog).toHaveTextContent('delivers the whole stream once more')
    expect(dialog).not.toHaveTextContent('is deleted too')
  })

  it('warns that an interest stream drops what only this consumer wanted', () => {
    ask(position({}), 'interest')
    expect(screen.getByRole('dialog')).toHaveTextContent('what waits for this one alone is deleted too')
  })
})
