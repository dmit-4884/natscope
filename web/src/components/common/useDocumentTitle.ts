import { useEffect } from 'react'
import { useLocation, useMatches, type Params } from 'react-router-dom'
import { useActiveConnection } from '@/contexts/connection'
import { isSettingsPath } from '@/utils/paths'

/** The `handle` of a route: its page in the title of the browser tab. */
export interface PageHandle {
  title: string | ((params: Params) => string)
}

/** Names the page first, as a narrow tab shows no more, then the connection, so tabs on two servers do not look alike. */
export function useDocumentTitle(): void {
  const match = useMatches()
    .filter((m) => m.handle !== undefined)
    .pop()
  const { connection, isMissing } = useActiveConnection()
  const inSettings = isSettingsPath(useLocation().pathname)

  const parts: string[] = []
  if (match) {
    const { title } = match.handle as PageHandle
    parts.push(typeof title === 'function' ? title(match.params) : title)
  }
  if (!inSettings && isMissing) parts.push('Connection not found')
  if (!inSettings && connection) parts.push(connection.label ? `${connection.name} [${connection.label.text}]` : connection.name)
  const title = parts.length > 0 ? `${parts.join(' · ')} — Natscope` : 'Natscope'

  useEffect(() => {
    document.title = title
  }, [title])
}
