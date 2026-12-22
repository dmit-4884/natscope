import { createContext, useCallback, useContext, useId, useLayoutEffect } from 'react'

export interface UnsavedChanges {
  /** Marks the page part `id` as holding input that leaving would lose. */
  setDirty: (id: string, dirty: boolean) => void
  /** Runs the action, after asking when the page holds unsaved input or the action itself `losesInput`. */
  leave: (action: () => void, losesInput?: boolean) => void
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

/** For actions that drop input without a navigation, such as a switch of the connection or of the item in an editor. */
export function useLeave(): UnsavedChanges['leave'] {
  return useContext(UnsavedChangesContext).leave
}
