import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  bulkCreateTemplates,
  createTemplate,
  deleteAllTemplates,
  deleteTemplate,
  listTemplates,
  updateTemplate,
  type MessageTemplate,
  type TemplateInput,
} from '@/api/templates'

const TEMPLATES_QUERY_KEY = ['templates'] as const

export function useTemplates() {
  return useQuery({
    queryKey: TEMPLATES_QUERY_KEY,
    queryFn: listTemplates,
    staleTime: 30_000,
  })
}

interface SearchContext {
  subject?: string
  messageType?: string
}

export interface TemplateSearchResult {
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

export function useCreateTemplate() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: createTemplate,
    onSuccess: () => qc.invalidateQueries({ queryKey: TEMPLATES_QUERY_KEY }),
    meta: { silent: true },
  })
}

export function useUpdateTemplate() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<TemplateInput> }) => updateTemplate(id, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: TEMPLATES_QUERY_KEY }),
    meta: { silent: true },
  })
}

export function useDeleteTemplate() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: deleteTemplate,
    onSuccess: () => qc.invalidateQueries({ queryKey: TEMPLATES_QUERY_KEY }),
    meta: { silent: true },
  })
}

export function useBulkCreateTemplates() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: bulkCreateTemplates,
    onSuccess: () => qc.invalidateQueries({ queryKey: TEMPLATES_QUERY_KEY }),
    meta: { silent: true },
  })
}

export function useDeleteAllTemplates() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: deleteAllTemplates,
    onSuccess: () => qc.invalidateQueries({ queryKey: TEMPLATES_QUERY_KEY }),
    meta: { silent: true },
  })
}

export type { MessageTemplate, TemplateInput }
