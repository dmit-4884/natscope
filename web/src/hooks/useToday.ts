import { useSyncExternalStore } from 'react'
import { addDays, startOfDay } from 'date-fns'

/** The start of today in milliseconds; changes at midnight. */
export function useToday(): number {
  return useSyncExternalStore(untilMidnight, () => startOfDay(new Date()).getTime())
}

/** A timer of a sleeping computer stands still, so the clock is looked at once a minute. */
const LOOK_EVERY_MS = 60_000

function untilMidnight(onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>
  const wait = () => {
    const left = addDays(startOfDay(new Date()), 1).getTime() - Date.now()
    timer = setTimeout(() => {
      onChange()
      wait()
    }, Math.min(left + 1, LOOK_EVERY_MS))
  }
  wait()
  return () => clearTimeout(timer)
}
