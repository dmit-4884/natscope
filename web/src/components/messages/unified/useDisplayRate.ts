import { useState } from 'react'
import { useLivePolicy, useSettings } from '@/contexts/settings'

/**
 * The display rate of one live view. The preference is what a view starts with: from then on the view keeps its rate,
 * whatever somebody chooses in another tab, and a choice made in the view stays there.
 */
export function useDisplayRate(isLive: boolean, chosen: number | undefined): { rate: number; preferred: number } {
  const isKnown = useSettings().data !== undefined
  const preferred = useLivePolicy().maxDisplayRate
  const [startedWith, setStartedWith] = useState<number | null>(null)
  if (isLive && isKnown && startedWith === null) setStartedWith(preferred)
  if (!isLive && startedWith !== null) setStartedWith(null)
  return { rate: chosen ?? startedWith ?? preferred, preferred }
}
