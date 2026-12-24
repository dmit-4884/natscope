import { useEffect, type MouseEvent } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { useDisplayPreferences } from '@/contexts/settings'
import { useSharedData } from '@/contexts/connection'
import { useSourceChanges } from '@/contexts/proto'
import { useVisibleHeight } from '@/hooks/useVisibleHeight'
import { toast } from '@/utils/toast'
import Toaster from './Toaster'
import CommandPalette from './CommandPalette'
import { MAIN_CONTENT_ID } from './MainContent'
import { UnsavedChangesProvider } from './UnsavedChangesProvider'
import { useDocumentTitle } from './useDocumentTitle'

const NAVIGATION_TOAST_GRACE_MS = 1000

/**
 * Dismisses open toasts when the route changes. Without this, an error
 * toast triggered on the Publish tab stays visible after the user
 * opens another page or switches connection — confusing because its
 * context no longer applies.
 */
function useDismissToastsOnRouteChange() {
  const { pathname } = useLocation()
  useEffect(() => {
    toast.dismissShownBefore(Date.now() - NAVIGATION_TOAST_GRACE_MS)
  }, [pathname])
}

/** Moves the focus without the hash navigation of the link, which the router does not know and Back would stop at. */
function skipToMain(event: MouseEvent<HTMLAnchorElement>) {
  event.preventDefault()
  document.getElementById(MAIN_CONTENT_ID)?.focus()
}

export default function RootLayout() {
  const density = useDisplayPreferences().density
  useDismissToastsOnRouteChange()
  useDocumentTitle()
  useVisibleHeight()
  useSharedData()
  useSourceChanges()

  return (
    <UnsavedChangesProvider>
      <div className="h-[var(--visible-height)] bg-surface-tertiary flex flex-col overflow-hidden" data-density={density}>
        {/* Skip link for keyboard users */}
        <a href={`#${MAIN_CONTENT_ID}`} onClick={skipToMain} className="skip-link">
          Skip to main content
        </a>
        <Outlet />
        <Toaster />
        <CommandPalette />
      </div>
    </UnsavedChangesProvider>
  )
}
