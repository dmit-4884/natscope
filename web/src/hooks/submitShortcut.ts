import type { KeyboardEvent } from 'react'
import type { SubmitEvent } from './useSubmit'

const OVERLAY_SELECTOR = '[role="dialog"], [role="listbox"], [role="menu"]'

/** Whether the event started in the form itself. React also hands over the events of dialogs and popups the form opened. */
function fromForm(event: KeyboardEvent<HTMLElement>): boolean {
  const form = event.currentTarget
  const target = event.target as Element
  const overlay = target.closest(OVERLAY_SELECTOR)
  return form.contains(target) && (!overlay || !form.contains(overlay))
}

/** The `onKeyDown` of a form that Ctrl/Cmd+Enter sends. An editor that used the keys itself has called preventDefault. */
export function onSubmitShortcut(submit: (event: SubmitEvent) => void) {
  return (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.defaultPrevented || !fromForm(event)) return
    event.preventDefault()
    submit(event)
  }
}
