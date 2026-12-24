import { useMemo, useRef } from 'react'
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
import { isOutcomeUnknown } from '@/api/errors'
import { sharedDataChanged } from '@/hooks/sharedData'
import { stableJson } from '@/utils/stableJson'

const TEMPLATES_QUERY_KEY = ['templates'] as const

const valuesOf = ({ name, subject, messageType, data, headers = {}, wildcards = [] }: TemplateInput) =>
  stableJson({ name, subject, messageType, data, headers, wildcards })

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

/**
 * Saves a template once. When the answer is lost, the list tells whether the template is there; a list that does not load
 * either is asked before the next try, so that trying again does not make a second one.
 */
export function useCreateTemplate() {
  const qc = useQueryClient()
  const unanswered = useRef<{ values: string; knownIds: Set<string> } | null>(null)

  const findSaved = async (values: string) => {
    if (unanswered.current?.values !== values) return undefined
    const { knownIds } = unanswered.current
    const saved = (await listTemplates()).find((t) => !knownIds.has(t.id) && valuesOf(t) === values)
    unanswered.current = null
    return saved
  }

  return useMutation({
    mutationFn: async (input: TemplateInput) => {
      const values = valuesOf(input)
      const saved = await findSaved(values)
      if (saved) return saved
      const knownIds = new Set(qc.getQueryData<MessageTemplate[]>(TEMPLATES_QUERY_KEY)?.map((t) => t.id))
      try {
        return await createTemplate(input)
      } catch (error) {
        if (!isOutcomeUnknown(error)) throw error
        unanswered.current = { values, knownIds }
        const found = await findSaved(values).catch(() => undefined)
        if (found) return found
        throw error
      }
    },
    onSettled: () => sharedDataChanged(qc, 'templates'),
    meta: { silent: true },
  })
}

export function useUpdateTemplate() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<TemplateInput> }) => updateTemplate(id, patch),
    // After a refusal too: the template may be gone.
    onSettled: () => sharedDataChanged(qc, 'templates'),
    meta: { silent: true },
  })
}

export function useDeleteTemplate() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: deleteTemplate,
    // After a refusal too: the template may be gone.
    onSettled: () => sharedDataChanged(qc, 'templates'),
    meta: { silent: true },
  })
}

export function useBulkCreateTemplates() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: bulkCreateTemplates,
    onSuccess: () => sharedDataChanged(qc, 'templates'),
    meta: { silent: true },
  })
}

export function useDeleteAllTemplates() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: deleteAllTemplates,
    onSuccess: () => sharedDataChanged(qc, 'templates'),
    meta: { silent: true },
  })
}

export type { MessageTemplate, TemplateInput }
