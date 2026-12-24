import { useEffect, useState } from 'react'
import { fixFieldsFirst } from '@/components/ui'

/**
 * What is wrong in a configuration edited as a form or as JSON; the other view opens and the value is sent without it.
 * `onBroken` is told whether there is a mistake.
 */
export function useEditorErrors(onBroken?: (isBroken: boolean) => void) {
  const [jsonError, setJsonError] = useState<string | null>(null)
  const [wrongFields, setWrongFields] = useState<string[]>([])
  const reason = jsonError !== null ? 'Fix the JSON first.' : fixFieldsFirst(wrongFields)
  const isBroken = reason !== undefined
  useEffect(() => onBroken?.(isBroken), [onBroken, isBroken])
  useEffect(() => () => onBroken?.(false), [onBroken])
  return { setJsonError, setWrongFields, reason }
}

export type EditorErrors = ReturnType<typeof useEditorErrors>
