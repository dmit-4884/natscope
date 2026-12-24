import { describe, expect, it, vi } from 'vitest'
import { useState, type ReactNode } from 'react'
import { fireEvent, render, screen, waitFor } from '@/test/utils'
import { SubjectAutocomplete } from '@/components/common/SubjectAutocomplete'
import { DestructiveConfirm, Dropdown, Modal } from '@/components/ui'

function Opener({ children }: { children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && children(() => setOpen(false))}
    </>
  )
}

function openDialog(children: (close: () => void) => ReactNode) {
  render(<Opener>{children}</Opener>)
  const opener = screen.getByRole('button', { name: 'Open' })
  opener.focus()
  fireEvent.click(opener)
  return opener
}

describe('useDialogA11y focus', () => {
  it('leaves the focus in the autoFocus field and returns it to the opener', async () => {
    const opener = openDialog((close) => (
      <DestructiveConfirm isOpen title="Delete" description="Gone" requireTypedName="ORDERS" onCancel={close} onConfirm={vi.fn()} />
    ))

    await new Promise(requestAnimationFrame)
    expect(screen.getByPlaceholderText('ORDERS')).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(opener).toHaveFocus()
  })

  it('prefers a marked element, then the first form field, over the Close button', async () => {
    openDialog((close) => (
      <Modal isOpen onClose={close} title="Rename">
        <input aria-label="Name" />
        <input aria-label="Note" data-autofocus />
      </Modal>
    ))
    await waitFor(() => expect(screen.getByLabelText('Note')).toHaveFocus())
  })

  it('focuses the first form field when nothing is marked', async () => {
    openDialog((close) => (
      <Modal isOpen onClose={close} title="Rename">
        <input aria-label="Name" />
      </Modal>
    ))
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())
  })

  it('focuses the first control of a dialog without fields', async () => {
    openDialog((close) => (
      <Modal isOpen onClose={close} title="About">
        <p>Text</p>
      </Modal>
    ))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Close modal' })).toHaveFocus())
  })
})

describe('useDialogA11y Escape', () => {
  it.each([
    ['suggestions', <SubjectAutocomplete key="s" value="" onChange={() => {}} options={['orders.>']} placeholder="subject" />, () => {
      fireEvent.focus(screen.getByPlaceholderText('subject'))
      return screen.getByPlaceholderText('subject')
    }],
    ['a dropdown', <Dropdown key="d" label="Size" value="a" options={[{ value: 'a', label: 'Small' }]} />, () => {
      fireEvent.click(screen.getByRole('combobox', { name: 'Size' }))
      return screen.getByRole('combobox', { name: 'Size' })
    }],
  ])('closes %s first and the dialog next', (_name, field, openList) => {
    openDialog((close) => (
      <Modal isOpen onClose={close} title="Edit">
        {field}
      </Modal>
    ))
    const target = openList()
    expect(screen.getByRole('listbox')).toBeInTheDocument()

    fireEvent.keyDown(target, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    fireEvent.keyDown(target, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('takes the Tab key around the dialog itself, one stop per group of radio buttons', async () => {
    openDialog((close) => (
      <Modal isOpen onClose={close} title="Rename" showCloseButton={false}>
        <input aria-label="Name" />
        <input type="radio" name="kind" aria-label="A" />
        <input type="radio" name="kind" aria-label="B" defaultChecked />
        <button type="button" disabled>
          Locked
        </button>
        <button type="button">Save</button>
      </Modal>
    ))
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())
    const tab = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey })

    tab()
    expect(screen.getByLabelText('B')).toHaveFocus()
    tab()
    expect(screen.getByRole('button', { name: 'Save' })).toHaveFocus()
    tab()
    expect(screen.getByLabelText('Name')).toHaveFocus()
    tab(true)
    expect(screen.getByRole('button', { name: 'Save' })).toHaveFocus()
  })
})
