import { describe, expect, it } from 'vitest'
import { render, screen } from '@/test/utils'
import { HelpModal } from './HelpModal'

describe('HelpModal', () => {
  it('names the lists the density changes', () => {
    render(<HelpModal helpKey="display.density" onClose={() => {}} />)
    expect(screen.getByRole('dialog')).toHaveTextContent('Stream → Messages, and Subscribe')
    expect(screen.getByRole('dialog')).toHaveTextContent('Other lists keep their size')
  })

  it('shows History the way it goes on, without pages', () => {
    render(<HelpModal helpKey="display.defaultViewMode" onClose={() => {}} />)
    expect(screen.getByRole('dialog')).toHaveTextContent('Load more')
    expect(screen.getByRole('dialog')).not.toHaveTextContent('Page 1')
  })
})
