import { useRef } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { isOutcomeUnknown } from '@/api/errors'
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
import { sharedDataChanged } from '@/hooks/sharedData'
import { stableJson } from '@/utils/stableJson'
import { templateKeys } from '../queries/templateKeys'

const valuesOf = ({ name, subject, messageType, data, headers = {}, wildcards = [] }: TemplateInput) =>
  stableJson({ name, subject, messageType, data, headers, wildcards })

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
      const knownIds = new Set(qc.getQueryData<MessageTemplate[]>(templateKeys.all)?.map((t) => t.id))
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
