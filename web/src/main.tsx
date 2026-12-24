import './zodConfig'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from 'react-router-dom'
import { ErrorBoundary } from './components/common/ErrorBoundary'
import { createQueryClient } from './hooks/queryClient'
import { preloadRoutes, router } from './router'
import { focusClickedButton, pressOncePerDoubleClick } from './utils/clicks'
import { dropOldDrafts } from './stores/drafts/draftStore'
import './index.css'

// Global error handlers for uncaught errors
window.onerror = (message, source, lineno, colno, error) => {
  // The browser puts a resize it could not report within the frame off to the next one and calls that an error.
  if (typeof message === 'string' && message.startsWith('ResizeObserver loop')) return true
  console.error('Global error:', { message, source, lineno, colno, error })
}

window.onunhandledrejection = (event) => {
  console.error('Unhandled promise rejection:', event.reason)
}

pressOncePerDoubleClick()
focusClickedButton()

const queryClient = createQueryClient()

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>,
)

window.setTimeout(() => {
  preloadRoutes()
  dropOldDrafts()
}, 500)
