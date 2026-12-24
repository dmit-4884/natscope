import { Link, useNavigate } from 'react-router-dom'
import { tabPage, useConnectionId } from '@/contexts/connection'
import { CHOOSE_CONNECTION, connectionIdOf, connectionPaths, HOME_PATH } from '@/utils/paths'

export default function NotFoundPage() {
  const navigate = useNavigate()
  // The router counts its entries: at the first one, Back would leave the application.
  const canGoBack = ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0

  // The connection of this tab, even where the address has none. The last one used may be that of another tab.
  const connectionId = connectionIdOf(tabPage(useConnectionId()) ?? '')
  const home = connectionId ? { to: connectionPaths(connectionId).streams } : { to: HOME_PATH, state: CHOOSE_CONNECTION }

  return (
    <div className="flex flex-1 min-h-0 bg-surface-primary overflow-y-auto p-4">
      <div className="m-auto text-center">
        <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-surface-tertiary flex items-center justify-center">
          <svg className="w-8 h-8 text-content-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>

        <p aria-hidden="true" className="text-5xl font-bold text-gray-200 mb-1">404</p>
        <h1 className="text-lg font-semibold text-content-primary mb-1">Page Not Found</h1>
        <p className="text-sm text-content-tertiary mb-6 max-w-sm">
          The page you're looking for doesn't exist or has been moved.
        </p>

        <div className="flex items-center justify-center gap-3">
          {canGoBack && (
            <button
              onClick={() => navigate(-1)}
              className="px-4 py-2 text-sm font-medium text-gray-700 bg-surface-primary border border-border-strong rounded-md hover:bg-surface-secondary transition-colors"
            >
              Go Back
            </button>
          )}
          <Link
            {...home}
            className="px-4 py-2 text-sm font-medium text-content-inverse bg-accent rounded-md hover:bg-accent-hover transition-colors"
          >
            Go Home
          </Link>
        </div>
      </div>
    </div>
  )
}
