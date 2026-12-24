import { useEffect, useState } from 'react'
import { rebaseEdit } from '@/utils/rebaseEdit'
import { stableJson } from '@/utils/stableJson'

interface Edit<T> {
  isEditing: boolean
  formDraft: T | null
  formBase: T | null
}

interface Options<T> extends Edit<T> {
  /** The configuration on the server; null until it is read. */
  current: T | null
  /** When the draft was changed last. */
  editedAt: number | null
  onChange: (change: { formDraft: T; formBase: T }) => void
  /** The form shows text that is no configuration yet, so the draft does not hold what the user typed: it must not change. */
  isTextBroken?: boolean
}

export interface EditState {
  /** When the user left the edit that this visit continues; null for an edit started now. */
  resumedAt: number | null
  /** The fields that changed on the server during the edit. */
  changed: string[]
  contested: string[]
  /** The lists that hold the entries of both. */
  merged: string[]
  /** The new values wait for the user to finish the text. */
  isWaiting: boolean
}

const NEW_EDIT: EditState = { resumedAt: null, changed: [], contested: [], merged: [], isWaiting: false }

/** Starts an edit from the current configuration and moves it along whenever that changes. */
export function useRebasedEdit<T extends object>({ isEditing, formDraft, formBase, current, editedAt, onChange, isTextBroken = false }: Options<T>): EditState {
  const [state, setState] = useState<EditState>(() => (isEditing ? { ...NEW_EDIT, resumedAt: editedAt } : NEW_EDIT))

  useEffect(() => {
    if (!isEditing) setState(NEW_EDIT)
  }, [isEditing])

  useEffect(() => {
    if (!isEditing || !current) return
    if (!formDraft || !formBase) {
      onChange({ formDraft: current, formBase: current })
      return
    }
    if (stableJson(formBase) === stableJson(current)) return
    const { draft, changed, contested, merged } = rebaseEdit(formBase, formDraft, current)
    if (!isTextBroken) onChange({ formDraft: draft, formBase: current })
    setState((previous) => ({
      ...previous,
      isWaiting: isTextBroken,
      changed: [...new Set([...previous.changed, ...changed])],
      merged: [...new Set([...previous.merged, ...merged])],
      contested: [...new Set([...previous.contested.filter((key) => !changed.includes(key)), ...contested])],
    }))
  }, [isEditing, current, formDraft, formBase, onChange, isTextBroken])

  return state
}
