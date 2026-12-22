import { describe, expect, it } from 'vitest'
import { useState } from 'react'
import { fireEvent, render, screen } from '@/test/utils'
import type { StreamSource } from '@/types/management'
import { StreamSourcesArrayEditor } from './StreamSourcesArrayEditor'

function Editor() {
  const [sources, setSources] = useState<StreamSource[] | undefined>()
  return <StreamSourcesArrayEditor value={sources} onChange={setSources} />
}

describe('StreamSourcesArrayEditor', () => {
  it('keeps a source while its filter is filled before its name', () => {
    render(<Editor />)
    fireEvent.click(screen.getByRole('button', { name: 'Add source' }))

    fireEvent.change(screen.getByPlaceholderText('orders.created'), { target: { value: 'orders.eu' } })

    expect(screen.getByPlaceholderText('orders.created')).toHaveValue('orders.eu')
    expect(screen.getByText(/without one is not saved/)).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('ORDERS'), { target: { value: 'ORDERS' } })
    expect(screen.queryByText(/without one is not saved/)).not.toBeInTheDocument()
  })

  it('keeps a source whose name is cleared to type another', () => {
    render(<Editor />)
    fireEvent.click(screen.getByRole('button', { name: 'Add source' }))
    fireEvent.change(screen.getByPlaceholderText('ORDERS'), { target: { value: 'OLD' } })

    fireEvent.change(screen.getByPlaceholderText('ORDERS'), { target: { value: '' } })

    expect(screen.getByPlaceholderText('ORDERS')).toHaveValue('')
  })
})
