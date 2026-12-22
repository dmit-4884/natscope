import { useEffect, useMemo, useState } from 'react'
import { getErrorMessage } from '@/api/errors'
import type { FilterValues } from '@/types/messages'
import { toLiveFilter, usesRegex, type LiveFilter } from './liveFilter'
import { loadRegexCompiler, type RegexCompiler } from './regexEngine'

/** The live filter of the list; loads the regular expression engine when the filters need it. */
export function useLiveFilter(filters: FilterValues): LiveFilter {
  const wanted = usesRegex(filters)
  const [engine, setEngine] = useState<{ compile: RegexCompiler } | { failure: unknown } | null>(null)

  useEffect(() => {
    if (!wanted) return
    let current = true
    loadRegexCompiler().then(
      (compile) => current && setEngine({ compile }),
      (failure: unknown) => current && setEngine({ failure }),
    )
    return () => {
      current = false
    }
  }, [wanted])

  return useMemo(() => {
    if (wanted && engine && 'failure' in engine) {
      return { accepts: () => false, error: `The regular expression engine did not load: ${getErrorMessage(engine.failure)}` }
    }
    return toLiveFilter(filters, engine && 'compile' in engine ? engine.compile : null)
  }, [filters, wanted, engine])
}
