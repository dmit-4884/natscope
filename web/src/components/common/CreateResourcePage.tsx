import { useState, type ReactNode } from 'react'
import { useOutletContext } from 'react-router-dom'
import type { z } from 'zod'
import { Button, SubmitButton, tabPanelProps } from '@/components/ui'
import type { EditorMode } from '@/stores/drafts/editorDrafts'
import { stableJson } from '@/utils/stableJson'
import { ConfigEditor, EditorModeTabs } from './ConfigEditor'
import type { ConnectionOutletContext } from './ConnectedLayout'
import { PageFrame } from './PageFrame'
import { useEditorErrors } from './useEditorErrors'
import { useUnsavedChanges } from './unsavedChanges'

interface CreateResourcePageProps<T> {
  title: string
  /** Prefix of the ids that tie the mode tabs to their panels. */
  idPrefix: string
  initialValue: T
  value: T
  onChange: (value: T) => void
  schema: z.ZodType<T>
  /** The form view. */
  children: ReactNode
  /** Shown above the JSON view, which has no fields to put a message at. */
  jsonNotice?: ReactNode
  /** Why the value cannot be created yet. */
  blockedReason?: string
  submitLabel: string
  /** Creates the resource and returns the action that opens it, or nothing when it failed. */
  onCreate: () => Promise<(() => void) | undefined>
  onCancel: () => void
}

/** The page that creates a stream or a bucket, as a form or as JSON. */
export function CreateResourcePage<T>({
  title,
  idPrefix,
  initialValue,
  value,
  onChange,
  schema,
  children,
  jsonNotice,
  blockedReason,
  submitLabel,
  onCreate,
  onCancel,
}: CreateResourcePageProps<T>) {
  const { currentConnection } = useOutletContext<ConnectionOutletContext>()
  const [mode, setMode] = useState<EditorMode>('form')
  const errors = useEditorErrors()
  const release = useUnsavedChanges(errors.reason !== undefined || stableJson(value) !== stableJson(initialValue))
  const blocked = errors.reason ?? blockedReason

  const create = async () => {
    const open = await onCreate()
    if (!open) return
    release()
    open()
  }

  return (
    <PageFrame
      className="bg-surface-primary"
      header={
        <div className="px-4 pt-4 pb-3 border-b bg-surface-secondary">
          <h1 className="font-semibold text-content-primary">{title}</h1>
          <p className="text-sm text-content-tertiary mt-0.5 mb-3">
            {currentConnection?.name || currentConnection?.urls[0] || 'Unknown connection'}
          </p>
          <EditorModeTabs idPrefix={idPrefix} mode={mode} onChange={setMode} errors={errors} />
        </div>
      }
      bodyProps={{ ...tabPanelProps(idPrefix, mode), className: 'p-6 short:p-4' }}
      footer={
        <div className="flex items-center justify-end gap-3">
          {blocked && (
            <p className="mr-auto min-w-0 text-sm text-content-secondary short:hidden" data-testid="create-blocked-reason">
              {blocked}
            </p>
          )}
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <SubmitButton onSubmit={create} disabled={!!blocked}>
            {submitLabel}
          </SubmitButton>
        </div>
      }
    >
      <div className={mode === 'form' ? 'max-w-4xl' : 'flex h-full max-w-4xl flex-col'}>
        {mode === 'json' && jsonNotice}
        <div className={mode === 'form' ? undefined : 'min-h-0 flex-1'}>
          <ConfigEditor mode={mode} value={value} onChange={onChange} schema={schema} errors={errors}>
            {children}
          </ConfigEditor>
        </div>
      </div>
    </PageFrame>
  )
}
