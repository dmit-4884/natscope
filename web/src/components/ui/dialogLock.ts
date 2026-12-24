import { createContext, useContext, useLayoutEffect } from 'react'

export interface DialogLock {
  /** True while an action of the dialog runs. */
  isLocked: boolean
  /** Holds the dialog open until the returned function is called. */
  hold: () => () => void
}

export const DialogLockContext = createContext<DialogLock>({ isLocked: false, hold: () => () => {} })

/** Keeps the dialog around, if there is one, from closing while `isRunning`: closed, it would look like a cancelled action. */
export function useHoldDialog(isRunning: boolean): void {
  const { hold } = useContext(DialogLockContext)
  // A layout effect, so that the dialog is locked before the click that started the action is over.
  useLayoutEffect(() => (isRunning ? hold() : undefined), [isRunning, hold])
}

export const useIsDialogLocked = () => useContext(DialogLockContext).isLocked
