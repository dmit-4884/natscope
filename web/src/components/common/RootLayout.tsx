import { useEffect, type MouseEvent } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { useDisplayPreferences } from '@/contexts/settings'
import { useVisibleHeight } from '@/hooks/useVisibleHeight'
import { toast } from '@/utils/toast'
import Toaster from './Toaster'
import CommandPalette from './CommandPalette'
import { MAIN_CONTENT_ID } from './MainContent'
import { UnsavedChangesProvider } from './UnsavedChangesProvider'

const NAVIGATION_TOAST_GRACE_MS = 1000

/**
 * Dismisses open toasts when the route changes. Without this, an error
 * toast triggered on /streams/X/publish stays visible after the user
 * navigates to /streams or switches connection — confusing because its
 * context no longer applies.
 */
function useDismissToastsOnRouteChange() {
  const { pathname } = useLocation()
  useEffect(() => {
    toast.dismissShownBefore(Date.now() - NAVIGATION_TOAST_GRACE_MS)
  }, [pathname])
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function titleForPath(pathname: string): string {
  const seg = pathname.split('/').filter(Boolean).map(decodeURIComponent)
  const [root, name, sub] = seg
  switch (root) {
    case 'streams':
      if (!name) return 'Streams — Natscope'
      if (name === 'new' && !sub) return 'New stream — Natscope'
      return `${name}${sub ? ` · ${capitalize(sub)}` : ''} — Natscope`
    case 'kv':
      if (!name) return 'KV buckets — Natscope'
      if (name === 'new' && !sub) return 'New KV bucket — Natscope'
      return `${name} · KV — Natscope`
    case 'objects':
      if (!name) return 'Object buckets — Natscope'
      if (name === 'new' && !sub) return 'New object bucket — Natscope'
      return `${name} · Objects — Natscope`
    case 'settings':
      return `${capitalize(name ?? 'Settings')} · Settings — Natscope`
    case 'consumers':
      return 'Consumers — Natscope'
    case 'request':
      return 'Request / Reply — Natscope'
    case 'subscribe':
      return 'Subscribe — Natscope'
    case 'services':
      return 'Services — Natscope'
    default:
      return 'Natscope'
  }
}

function useDocumentTitle() {
  const { pathname } = useLocation()
  useEffect(() => {
    document.title = titleForPath(pathname)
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
