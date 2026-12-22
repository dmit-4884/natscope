import { createContext, useCallback, useContext, useId, useLayoutEffect } from 'react'

export interface UnsavedChanges {
  /** Marks the page part `id` as holding input that leaving would lose. */
  setDirty: (id: string, dirty: boolean) => void
  /** Runs the action, after asking when there is unsaved input. */
  leave: (action: () => void) => void
}

const withoutGuard: UnsavedChanges = { setDirty: () => undefined, leave: (action) => action() }

export const UnsavedChangesContext = createContext<UnsavedChanges>(withoutGuard)

/** Asks before the user leaves the page while `dirty`. The returned function lifts the guard, for a save that navigates away. */
export function useUnsavedChanges(dirty: boolean): () => void {
  const { setDirty } = useContext(UnsavedChangesContext)
  const id = useId()
  useLayoutEffect(() => {
    setDirty(id, dirty)
    return () => setDirty(id, false)
  }, [setDirty, id, dirty])
  return useCallback(() => setDirty(id, false), [setDirty, id])
}

/** For actions that end the page without a navigation of their own, such as a switch of the connection. */
export function useLeave(): UnsavedChanges['leave'] {
  return useContext(UnsavedChangesContext).leave
}
