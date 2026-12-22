import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useBlocker } from 'react-router-dom'
import { DestructiveConfirm } from '@/components/ui'
import { UnsavedChangesContext, type UnsavedChanges } from './unsavedChanges'

/** Holds which parts of the page have unsaved input and asks before a navigation, a closed tab or `leave` drops it. */
export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const dirty = useRef(new Set<string>())
  const [pending, setPending] = useState<{ run: () => void } | null>(null)

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => dirty.current.size > 0 && currentLocation.pathname !== nextLocation.pathname,
  )

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty.current.size > 0) event.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  const setDirty = useCallback((id: string, isDirty: boolean) => {
    if (isDirty) dirty.current.add(id)
    else dirty.current.delete(id)
  }, [])
  const leave = useCallback((action: () => void, losesInput = false) => {
    if (dirty.current.size === 0 && !losesInput) action()
    else setPending({ run: action })
  }, [])
  const value = useMemo<UnsavedChanges>(() => ({ setDirty, leave }), [setDirty, leave])

  const stay = () => {
    setPending(null)
    if (blocker.state === 'blocked') blocker.reset()
  }
  const discard = () => {
    dirty.current.clear()
    setPending(null)
    if (blocker.state === 'blocked') blocker.proceed()
    pending?.run()
  }

  return (
    <UnsavedChangesContext.Provider value={value}>
      {children}
      <DestructiveConfirm
        isOpen={pending !== null || blocker.state === 'blocked'}
        title="Discard unsaved changes"
        description="You have unsaved edits. Leave without saving?"
        tone="warning"
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onCancel={stay}
        onConfirm={discard}
      />
    </UnsavedChangesContext.Provider>
  )
}
