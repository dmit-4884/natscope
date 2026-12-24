import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@/test/utils'
import { ConnectionConfirm } from './ConnectionConfirm'

vi.mock('./ConnectionTarget', () => ({ ConnectionTarget: () => <p>on prod</p> }))

const onConfirm = vi.fn()
const onDontAskAgain = vi.fn()
const show = (offered = true) =>
  render(
    <ConnectionConfirm isOpen title="Delete Key" description="gone" onCancel={vi.fn()} onConfirm={onConfirm} onDontAskAgain={offered ? onDontAskAgain : undefined} />,
  )
const box = () => screen.queryByRole('checkbox', { name: "Don't ask again" })

describe('ConnectionConfirm', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('stops asking only when the user ticks the box and confirms', () => {
    show()
    fireEvent.click(box()!)
    expect(onDontAskAgain).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(onDontAskAgain).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('goes on asking otherwise', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(onDontAskAgain).not.toHaveBeenCalled()
  })

  it('has no box where the question always comes', () => {
    show(false)
    expect(box()).not.toBeInTheDocument()
  })
})
