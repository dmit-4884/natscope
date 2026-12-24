import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { useLocation, useNavigate, type Location } from 'react-router-dom'

/**
 * What a page shows, such as its search and the open item, kept in the query of its address: Back, a reload and a copied
 * link bring it back. A value left out of the address is ''.
 *
 * The setter keeps its identity. Calls in a row add up, and one made after the page is gone does nothing.
 */
export function useAddressState<Name extends string>(...names: Name[]) {
  const location = useLocation()
  const navigate = useNavigate()
  const latest = useRef<Location | null>(null)
  useLayoutEffect(() => {
    latest.current = location
    return () => {
      latest.current = null
    }
  }, [location])

  const list = names.join(' ')
  const values = useMemo(() => {
    const query = new URLSearchParams(location.search)
    return Object.fromEntries(list.split(' ').map((name) => [name, query.get(name) ?? ''])) as Record<Name, string>
  }, [location.search, list])

  const set = useCallback(
    (patch: Partial<Record<Name, string>>) => {
      const current = latest.current
      if (!current) return
      const query = new URLSearchParams(current.search)
      let isChanged = false
      for (const [name, value] of Object.entries(patch) as [Name, string][]) {
        if ((query.get(name) ?? '') === value) continue
        isChanged = true
        if (value) query.set(name, value)
        else query.delete(name)
      }
      if (!isChanged) return
      const text = query.toString()
      const search = text && `?${text}`
      latest.current = { ...current, search }
      navigate({ pathname: current.pathname, search, hash: current.hash }, { replace: true, state: current.state })
    },
    [navigate],
  )
  return [values, set] as const
}
