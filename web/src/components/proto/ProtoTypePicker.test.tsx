import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@/test/utils'
import { ProtoTypePicker } from './ProtoTypePicker'

const state = vi.hoisted(() => ({ types: {}, sources: [] as object[] }))
vi.mock('@/contexts/proto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/proto')>()),
  useMessageTypes: () => ({ messages: [], isLoading: false, isLoadingError: false, ...state.types }),
  useProtoSources: () => ({ data: state.sources }),
}))

const ORDER = { fullName: 'acme.orders.v1.Order', packageName: 'acme.orders.v1', sourceId: 'acme', kind: 'message', dependency: false }

describe('ProtoTypePicker', () => {
  beforeEach(() => {
    state.types = { messages: [ORDER, { ...ORDER, sourceId: 'other', fullName: 'other.Type' }] }
    state.sources = [{ id: 'acme', name: 'acme', enabled: true }]
  })
  const renderPicker = (value = '', sourceId = 'acme') => {
    const onChange = vi.fn()
    render(
      <>
        <label htmlFor="type">Message type</label>
        <ProtoTypePicker id="type" sourceId={sourceId} value={value} onChange={onChange} />
      </>,
    )
    return onChange
  }

  it('keeps its loading note out of sight for a quick answer', () => {
    state.types = { isLoading: true }
    renderPicker()
    expect(screen.getByText('Loading types…')).toHaveClass('reveal-after-delay')
  })

  it.each(['acme.orders.v1.Order', 'order', 'acme.orders.v1 · Order', ' orders.v1.Order '])('finds a type by %s', (text) => {
    const onChange = renderPicker()
    fireEvent.click(screen.getByRole('button', { name: 'Message type' }))
    fireEvent.change(screen.getByRole('combobox'), { target: { value: text } })
    fireEvent.click(screen.getByRole('option', { name: 'acme.orders.v1 · Order' }))
    expect(onChange).toHaveBeenCalledWith('acme.orders.v1.Order')
  })

  it('keeps showing a type the source has lost and says so', () => {
    renderPicker('acme.orders.v1.Gone')
    expect(screen.getByRole('button', { name: 'Message type' })).toHaveTextContent('acme.orders.v1.Gone')
    expect(screen.getByText(/does not have the type/)).toBeInTheDocument()
  })

  it.each([
    ['off', [{ id: 'acme', name: 'acme', enabled: false }], /This source is off/],
    ['deleted', [], /This source was deleted/],
  ])('keeps the type of a source that is %s', (_name, sources, note) => {
    state.types = { messages: [] }
    state.sources = sources
    renderPicker(ORDER.fullName)
    expect(screen.getByRole('button', { name: 'Message type' })).toHaveTextContent(ORDER.fullName)
    expect(screen.getByText(note)).toBeInTheDocument()
  })
})
