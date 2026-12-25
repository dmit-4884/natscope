import { describe, expect, it } from 'vitest'
import { render, screen } from '@/test/utils'
import { DecodedType } from './DecodedType'

describe('DecodedType', () => {
  it('names the mapping a type comes from', () => {
    render(<DecodedType type="shop.Order" pattern="orders.>" detectedTestId="auto" />)
    expect(screen.getByText('shop.Order')).toBeInTheDocument()
    expect(screen.getByTestId('decoded-via')).toHaveTextContent('via orders.>')
    expect(screen.queryByTestId('auto')).not.toBeInTheDocument()
  })

  it('marks a type Natscope found by itself', () => {
    render(<DecodedType type="shop.Order" detectedFor="subject" detectedTestId="auto" />)
    expect(screen.getByTestId('auto')).toHaveTextContent('Auto-detected')
    expect(screen.queryByTestId('decoded-via')).not.toBeInTheDocument()
  })
})
