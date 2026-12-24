import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { writeClipboard } from './clipboard'

/** A page opened over plain http by the name of the machine: no clipboard, and the old command puts a copy event out. */
function withoutClipboard(command: () => boolean) {
  Object.defineProperty(navigator, 'clipboard', { value: undefined, writable: true, configurable: true })
  document.execCommand = vi.fn(command)
}

describe('writeClipboard', () => {
  const clipboard = navigator.clipboard
  let copied = ''

  beforeEach(() => {
    copied = ''
  })
  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', { value: clipboard, writable: true, configurable: true })
    document.body.innerHTML = ''
  })

  const copyCommand = () => {
    const event = new Event('copy', { bubbles: true, cancelable: true })
    Object.assign(event, { clipboardData: { setData: (_type: string, text: string) => (copied = text) } })
    document.activeElement!.dispatchEvent(event)
    return true
  }

  it('copies the text unchanged where the browser gives the page no clipboard', async () => {
    withoutClipboard(copyCommand)
    document.body.innerHTML = '<button>Copy</button>'
    document.querySelector('button')!.focus()

    await writeClipboard('{"a":1}\r\nжук 🙂')

    expect(copied).toBe('{"a":1}\r\nжук 🙂')
    expect(document.querySelector('textarea')).toBeNull()
    expect(document.activeElement).toBe(document.querySelector('button'))
  })

  it('says why when the browser refuses both ways', async () => {
    withoutClipboard(() => false)
    await expect(writeClipboard('x')).rejects.toThrow('over https and on localhost')
  })

  it('goes on to the old way when the browser refuses the new one', async () => {
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'))
    document.execCommand = vi.fn(copyCommand)
    await writeClipboard('text')
    expect(copied).toBe('text')
  })
})
