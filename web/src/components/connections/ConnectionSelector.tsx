import { Link, Navigate, useLocation } from 'react-router-dom'
import { lastConnectionId, useConnections, useSettingsPaths } from '@/contexts/connection'
import { LogoIcon, PlusIcon } from '@/components/ui'
import { MainContent } from '@/components/common/MainContent'
import { connectionPaths, OPEN_WHEN_SAVED, type CHOOSE_CONNECTION } from '@/utils/paths'
import { SavedConnectionList } from './SavedConnectionList'

export default function ConnectionSelector() {
  const settingsPaths = useSettingsPaths()
  /** The user wants to pick a connection, so the last one does not open by itself. */
  const choosing = (useLocation().state as Partial<typeof CHOOSE_CONNECTION> | null)?.choosing === true
  const lastId = lastConnectionId()
  const { data: savedConnections, isPending: loadingConnections } = useConnections()

  if (!choosing && lastId !== null) {
    if (loadingConnections) return null
    // Replaced, so Back leaves the application instead of landing here and being sent on again.
    if (savedConnections?.some((c) => c.id === lastId)) return <Navigate to={connectionPaths(lastId).streams} replace />
  }

  return (
    <MainContent className="overflow-y-auto bg-surface-secondary">
      {/* Auto margins center the column and, unlike centered alignment, keep its top in reach once it is taller than the window. */}
      <div className="m-auto max-w-lg w-full p-4">
        <div className="text-center mb-8">
          <LogoIcon className="mx-auto w-16 h-16 text-accent mb-4" />
          <h1 className="text-2xl font-bold text-content-primary">Natscope</h1>
          <p className="mt-2 text-sm text-content-tertiary">Connect to your NATS server to get started</p>
        </div>

        <SavedConnectionList pageOf={(id) => connectionPaths(id).streams} />

        <Link
          to={settingsPaths.newConnection}
          state={OPEN_WHEN_SAVED}
          className="w-full px-4 py-3 bg-accent hover:bg-accent-hover text-content-inverse font-medium rounded-lg flex items-center justify-center gap-2 transition-colors"
        >
          <PlusIcon className="w-5 h-5" />
          New Connection
        </Link>
        <p className="mt-4 text-center text-sm text-content-tertiary">
          <Link to={settingsPaths.root} className="text-accent hover:text-accent-text">
            Open settings
          </Link>{' '}
          to import a workspace or set up proto files.
        </p>
      </div>
    </MainContent>
  )
}
