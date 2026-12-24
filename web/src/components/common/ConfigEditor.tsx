import type { ReactNode } from 'react'
import type { z } from 'zod'
import { FieldErrors, JsonEditor, Tabs } from '@/components/ui'
import type { EditorMode } from '@/stores/drafts/editorDrafts'
import type { EditorErrors } from './useEditorErrors'

interface EditorModeTabsProps {
  /** Prefix of the ids that tie the tabs to their panels. */
  idPrefix: string
  mode: EditorMode
  onChange: (mode: EditorMode) => void
  errors: EditorErrors
}

/** Form or JSON. A view that holds a mistake stays: the other one would show the value without what was typed last. */
export function EditorModeTabs({ idPrefix, mode, onChange, errors }: EditorModeTabsProps) {
  const tab = (value: EditorMode, label: string) => ({ value, label, disabled: value !== mode && errors.reason !== undefined })
  return (
    <Tabs
      variant="pills"
      label="Editor mode"
      idPrefix={idPrefix}
      className="w-fit"
      value={mode}
      onChange={(next) => onChange(next as EditorMode)}
      tabs={[tab('form', 'Form View'), tab('json', 'JSON View')]}
    />
  )
}

interface ConfigEditorProps<T> {
  mode: EditorMode
  value: T
  onChange: (value: T) => void
  schema: z.ZodType<T>
  errors: EditorErrors
  immutableFields?: readonly string[]
  originalValue?: T | null
  /** JSON with a mistake, kept in the draft while it is there. */
  brokenText?: string | null
  onBrokenText?: (text: string | null) => void
  /** The form view. */
  children: ReactNode
}

export function ConfigEditor<T>({ mode, errors, children, ...json }: ConfigEditorProps<T>) {
  return mode === 'form' ? (
    <FieldErrors onChange={errors.setWrongFields}>{children}</FieldErrors>
  ) : (
    <JsonEditor {...json} onError={errors.setJsonError} />
  )
}
