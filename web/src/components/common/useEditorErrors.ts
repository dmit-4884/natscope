import { useState } from 'react'
import { fixFieldsFirst } from '@/components/ui'

/** What is wrong in a configuration edited as a form or as JSON; the other view opens and the value is sent without it. */
export function useEditorErrors() {
  const [jsonError, setJsonError] = useState<string | null>(null)
  const [wrongFields, setWrongFields] = useState<string[]>([])
  return { setJsonError, setWrongFields, reason: jsonError !== null ? 'Fix the JSON first.' : fixFieldsFirst(wrongFields) }
}

export type EditorErrors = ReturnType<typeof useEditorErrors>
