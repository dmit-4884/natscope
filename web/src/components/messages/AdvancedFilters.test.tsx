import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import type { FilterValues } from '@/types/messages'
import AdvancedFilters from './AdvancedFilters'
import { EMPTY_FILTERS } from './searchQuery'

const baseFilters: FilterValues = { ...EMPTY_FILTERS }

describe('AdvancedFilters', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('gives the date and time inputs their own accessible names', () => {
    render(<AdvancedFilters listDirection="backward" filters={baseFilters} onFiltersChange={vi.fn()} onClose={vi.fn()} />)

    expect(screen.getByLabelText('Start date')).toHaveAttribute('type', 'date')
    expect(screen.getByLabelText('Start time')).toHaveAttribute('type', 'time')
    expect(screen.getByLabelText('Subject')).toBeInTheDocument()
    expect(screen.getByLabelText('Payload Search')).toBeInTheDocument()
    expect(screen.getByLabelText('Start Sequence')).toBeInTheDocument()
  })

  it('fits below its button so Apply stays on screen', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 195, bottom: 227, left: 0 } as DOMRect)
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900)

    render(<AdvancedFilters listDirection="backward" filters={baseFilters} onFiltersChange={vi.fn()} onClose={vi.fn()} />)

    expect(screen.getByRole('dialog', { name: 'Filters' }).style.maxHeight).toBe('661px')
    vi.restoreAllMocks()
  })

  it('closes on Escape', () => {
    const onClose = vi.fn()
    render(<AdvancedFilters listDirection="backward" filters={baseFilters} onFiltersChange={vi.fn()} onClose={onClose} />)

    fireEvent.keyDown(screen.getByLabelText('Payload Search'), { key: 'Escape' })

    expect(onClose).toHaveBeenCalled()
  })

  it('takes the focus and gives it back to the button that opened it', () => {
    const panel = <AdvancedFilters listDirection="backward" filters={baseFilters} onFiltersChange={vi.fn()} onClose={vi.fn()} />
    const { rerender } = render(<button>Filters</button>)
    screen.getByRole('button').focus()
    rerender(<><button>Filters</button>{panel}</>)
    screen.getByRole('button', { name: 'Filters' }).focus()
    rerender(<><button>Filters</button></>)
    rerender(<><button>Filters</button>{panel}</>)
    expect(screen.getByRole('dialog', { name: 'Filters' })).toHaveFocus()
    screen.getByLabelText('Payload Search').focus()
    rerender(<><button>Filters</button></>)
    expect(screen.getByRole('button', { name: 'Filters' })).toHaveFocus()
  })

  it('offers the subjects of the stream to the arrow keys', () => {
    const onClose = vi.fn()
    render(
      <AdvancedFilters listDirection="backward" availableSubjects={['orders.new', 'orders.paid']} filters={baseFilters} onFiltersChange={vi.fn()} onClose={onClose} />,
    )
    const subject = screen.getByRole('combobox', { name: 'Subject' })
    fireEvent.focus(subject)
    fireEvent.keyDown(subject, { key: 'ArrowDown' })
    fireEvent.keyDown(subject, { key: 'ArrowDown' })
    fireEvent.keyDown(subject, { key: 'Enter' })
    expect(subject).toHaveValue('orders.paid')

    fireEvent.change(subject, { target: { value: 'orders' } })
    fireEvent.keyDown(subject, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(subject, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  it('applies on Enter in a field', () => {
    const onFiltersChange = vi.fn()
    render(<AdvancedFilters listDirection="backward" filters={baseFilters} onFiltersChange={onFiltersChange} onClose={vi.fn()} />)
    const payload = screen.getByLabelText('Payload Search')
    fireEvent.change(payload, { target: { value: 'ord-' } })

    fireEvent.submit(payload)

    expect(onFiltersChange).toHaveBeenCalledWith(expect.objectContaining({ contentFilter: 'ord-' }))
  })

  it('fills a time-only entry with the local date, not the UTC date', () => {
    expect(new Date('2026-06-12T23:30:00Z').getDate()).toBe(13)
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-12T23:30:00Z'))

    render(<AdvancedFilters listDirection="backward" filters={baseFilters} onFiltersChange={vi.fn()} onClose={vi.fn()} />)

    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '02:30' } })

    expect(screen.getByLabelText('Start date')).toHaveValue('2026-06-13')
  })

  it('says at the field what is wrong and does not apply it', () => {
    const onFiltersChange = vi.fn()
    render(<AdvancedFilters listDirection="backward" filters={EMPTY_FILTERS} onFiltersChange={onFiltersChange} onClose={vi.fn()} />)
    const set = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
    const apply = screen.getByRole('button', { name: 'Apply' })

    set('Header', '=abc')
    expect(screen.getByText('Enter the name of the header before the "=".')).toBeInTheDocument()
    expect(apply).toBeDisabled()
    set('Header', 'X=abc')

    set('Start Sequence', '100')
    set('Stop at Sequence', '500')
    expect(screen.getByText('The list goes from new to old, so it stops at 100 or below.')).toBeInTheDocument()
    expect(apply).toBeDisabled()
    set('Stop at Sequence', '50')
    fireEvent.click(apply)
    expect(onFiltersChange).toHaveBeenCalledWith(expect.objectContaining({ header: 'X=abc', startSequence: 100, stopSequence: 50 }))
  })
})
