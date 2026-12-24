import { useEffect, useState } from 'react'

/** Renders again every `ms` while `enabled`, for what tells how long ago something was. */
export function useTick(ms: number, enabled: boolean): void {
  const [, setTicks] = useState(0)
  useEffect(() => {
    if (!enabled) return
    const timer = setInterval(() => setTicks((n) => n + 1), ms)
    return () => clearInterval(timer)
  }, [ms, enabled])
}
