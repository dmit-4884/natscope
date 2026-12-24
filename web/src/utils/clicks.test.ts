import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { focusClickedButton, pressOncePerDoubleClick } from './clicks'

describe('pressOncePerDoubleClick', () => {
  let stop: () => void
  const pressed = vi.fn()
  const click = (selector: string, detail: number) =>
    document.querySelector(selector)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))

  beforeEach(() => {
    document.body.innerHTML = `
      <button id="delete-a"><svg></svg></button><button id="delete-b"></button>
      <div data-backdrop id="backdrop"></div><button data-repeatable id="add"></button><p id="text">text</p>`
    document.body.addEventListener('click', pressed)
    stop = pressOncePerDoubleClick()
  })
  afterEach(() => {
    stop()
    document.body.removeEventListener('click', pressed)
    pressed.mockReset()
  })

  it('drops the second half on the neighbor of a row that went away', () => {
    click('#delete-a svg', 1)
    click('#delete-b', 2)
    expect(pressed).toHaveBeenCalledTimes(1)
  })

  it('drops the second half on the backdrop of the dialog that the first one opened', () => {
    click('#delete-a', 1)
    click('#backdrop', 2)
    expect(pressed).toHaveBeenCalledTimes(1)
  })

  it('leaves the keyboard, repeatable buttons and text alone', () => {
    click('#delete-a', 0)
    click('#delete-a', 0)
    click('#add', 2)
    click('#add', 3)
    click('#text', 2)
    expect(pressed).toHaveBeenCalledTimes(5)
  })
})

describe('focusClickedButton', () => {
  it('focuses the button around the clicked icon, and leaves the keyboard alone', () => {
    const stop = focusClickedButton()
    document.body.innerHTML = '<button><i></i></button><p></p>'
    const icon = document.querySelector('i')!
    icon.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    expect(document.body).toHaveFocus()
    icon.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(document.querySelector('button')).toHaveFocus()
    stop()
  })
})
