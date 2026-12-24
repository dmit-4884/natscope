import { useState } from 'react'
import { changedSettings } from '@/api/configChanged'
import { getErrorMessage, isLinkError, isOutcomeUnknown } from '@/api/errors'
import { stableJson } from '@/utils/stableJson'
import { refusedField, type FieldIssue, type FieldSet } from './fields'

/** Keeps what NATS said about a configuration it refused, next to the field it is about, until the configuration changes. */
export function useRefusal<T extends object>(fields: FieldSet<T>, value: T | null) {
  const [refusal, setRefusal] = useState<{ of: string; message: string } | null>(null)
  const current = refusal?.of === stableJson(value) ? refusal : null
  const field = current ? refusedField(fields, current.message) : undefined
  const atField: FieldIssue<T>[] = current && field ? [{ field, message: `NATS refused it: ${current.message}` }] : []

  /** Returns whether the server gave an answer about the configuration, rather than none at all. */
  const report = (error: unknown): boolean => {
    if (isOutcomeUnknown(error) || isLinkError(error) || changedSettings(error)) return false
    setRefusal({ of: stableJson(value), message: getErrorMessage(error) })
    return true
  }
  return { report, atField, field, elsewhere: current && !field ? current.message : undefined }
}
