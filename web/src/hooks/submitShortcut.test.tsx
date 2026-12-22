import { createPortal } from 'react-dom'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@/test/utils'
import { onSubmitShortcut } from './submitShortcut'

const pressSubmit = (label: string) => fireEvent.keyDown(screen.getByLabelText(label), { key: 'Enter', ctrlKey: true })

describe('onSubmitShortcut', () => {
  it('sends the form from its own fields only', () => {
    const submit = vi.fn()
    render(
      <div onKeyDown={onSubmitShortcut(submit)}>
        <input aria-label="field" />
        <div role="dialog">
          <input aria-label="dialog field" />
        </div>
        {createPortal(<input aria-label="popup field" />, document.body)}
      </div>,
    )

    pressSubmit('dialog field')
    pressSubmit('popup field')
    expect(submit).not.toHaveBeenCalled()

    pressSubmit('field')
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('sends a form that is a dialog itself', () => {
    const submit = vi.fn()
    render(
      <div role="dialog">
        <div onKeyDown={onSubmitShortcut(submit)}>
          <input aria-label="field" />
        </div>
      </div>,
    )
    pressSubmit('field')
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('leaves the keys to an editor that used them', () => {
    const submit = vi.fn()
    render(
      <div onKeyDown={onSubmitShortcut(submit)}>
        <input aria-label="editor" onKeyDown={(e) => e.preventDefault()} />
      </div>,
    )
    pressSubmit('editor')
    expect(submit).not.toHaveBeenCalled()
  })
})
