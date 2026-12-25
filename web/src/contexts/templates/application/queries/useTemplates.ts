import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { listTemplates, type MessageTemplate } from '@/api/templates'
import { templateKeys } from './templateKeys'

export function useTemplates() {
  return useQuery({
    queryKey: templateKeys.all,
    queryFn: listTemplates,
    staleTime: 30_000,
  })
}

interface SearchContext {
  subject?: string
  messageType?: string
}

interface TemplateSearchResult {
  contextual: MessageTemplate[]
  rest: MessageTemplate[]
}

const sortByRecent = (a: MessageTemplate, b: MessageTemplate) => b.updatedAt - a.updatedAt

/** Context-aware client-side filter over the cached template list. */
export function useSearchTemplates(query: string, ctx: SearchContext = {}): TemplateSearchResult {
  const { data: templates = [] } = useTemplates()
  return useMemo(() => {
    const q = query.trim().toLowerCase()
    const matched = q
      ? templates.filter(
          (t) =>
            t.name.toLowerCase().includes(q) ||
            t.subject.toLowerCase().includes(q) ||
            t.messageType.toLowerCase().includes(q),
        )
      : [...templates]
    const contextual: MessageTemplate[] = []
    const rest: MessageTemplate[] = []
    for (const t of matched) {
      const matchesCtx =
        (ctx.messageType && t.messageType === ctx.messageType) ||
        (ctx.subject && t.subject === ctx.subject)
      if (matchesCtx) contextual.push(t)
      else rest.push(t)
    }
    contextual.sort(sortByRecent)
    rest.sort(sortByRecent)
    return { contextual, rest }
  }, [templates, query, ctx.subject, ctx.messageType])
}
