import { toast } from '@/utils/toast'

const REFUSED = 'The browser did not let the page copy. It does over https and on localhost, and only right after a click.'

/** The way of the pages a browser gives no clipboard to, such as one opened over plain http by the name of the machine. */
function copyBySelection(text: string): boolean {
  const focused = document.activeElement
  const area = document.createElement('textarea')
  area.value = text
  area.readOnly = true
  area.style.cssText = 'position:fixed;top:0;left:-9999px'
  // Inside an open dialog, because a dialog takes the focus back from anything out of it.
  const host = focused?.closest('[role="dialog"]') ?? document.body
  // A text area changes line breaks; the event carries the text as it is.
  const exact = (event: ClipboardEvent) => {
    event.clipboardData?.setData('text/plain', text)
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  host.appendChild(area)
  document.addEventListener('copy', exact, { capture: true })
  try {
    area.select()
    return document.execCommand('copy')
  } finally {
    document.removeEventListener('copy', exact, { capture: true })
    area.remove()
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
  }
}

/** Puts the text on the clipboard; throws an error that says why it is not there. */
export async function writeClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    if (!copyBySelection(text)) throw new Error(REFUSED)
  }
}

export async function copyText(text: string, successMessage = 'Copied to clipboard'): Promise<boolean> {
  try {
    await writeClipboard(text)
    toast.success(successMessage, { duration: 2000 })
    return true
  } catch (error) {
    toast.error((error as Error).message)
    return false
  }
}
