import { useEffect, useRef } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useActiveConnection } from '@/contexts/connection'
import { WarningIcon } from '@/components/ui'
import { pathOnConnection, settingsPaths } from '@/utils/paths'
import { SavedConnectionList } from './SavedConnectionList'
import { UnsentMessages } from './UnsentMessages'

interface Props {
  /** The name the connection had while this tab worked with it. */
  name?: string
}

/** What the address of a connection shows that this natscope does not have. The page of the link opens on another one. */
export function ConnectionNotFoundPage({ name }: Props) {
  const { pathname, search } = useLocation()
  const { connectionId, refetch } = useActiveConnection()

  // The list may be older than the link.
  const checked = useRef(false)
  useEffect(() => {
    if (checked.current) return
    checked.current = true
    refetch()
  }, [refetch])

  return (
    <div className="flex-1 overflow-y-auto flex bg-surface-secondary">
      <div className="m-auto max-w-lg w-full p-4">
        <div className="text-center mb-6">
          <WarningIcon className="mx-auto w-10 h-10 text-amber-500 mb-3" />
          <h1 className="text-lg font-semibold text-content-primary break-words">
            {name ? `Connection "${name}" was deleted` : 'Connection not found'}
          </h1>
          <p className="mt-2 text-sm text-content-tertiary">
            {name
              ? 'Choose another connection to open the same page there.'
              : 'Natscope has no connection with this address. It was deleted, or the link comes from another natscope. Choose a connection to open the same page there.'}
          </p>
        </div>
        {connectionId && <UnsentMessages key={connectionId} connectionId={connectionId} />}
        <SavedConnectionList pageOf={(id) => pathOnConnection(pathname + search, id)} />
        <p className="text-center text-sm">
          <Link to={settingsPaths(null).connections} className="text-accent hover:text-accent-text">
            Manage connections
          </Link>
        </p>
      </div>
    </div>
  )
}
