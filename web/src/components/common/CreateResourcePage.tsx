import { useState, type ReactNode } from 'react'
import { useOutletContext } from 'react-router-dom'
import type { z } from 'zod'
import { Button, JsonEditor, SubmitButton, Tabs, tabPanelProps } from '@/components/ui'
import type { ConnectionOutletContext } from './ConnectedLayout'
import { PageFrame } from './PageFrame'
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
  blockedReason,
  submitLabel,
  onCreate,
  onCancel,
}: CreateResourcePageProps<T>) {
  const { currentConnection } = useOutletContext<ConnectionOutletContext>()
  const [mode, setMode] = useState<'form' | 'json'>('form')
  const [jsonError, setJsonError] = useState<string | null>(null)
  const release = useUnsavedChanges(jsonError !== null || JSON.stringify(value) !== JSON.stringify(initialValue))
  const blocked = jsonError ? 'Fix the JSON first.' : blockedReason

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
          <Tabs
            variant="pills"
            label="Editor mode"
            idPrefix={idPrefix}
            className="w-fit"
            value={mode}
            onChange={(next) => setMode(next as 'form' | 'json')}
            tabs={[
              { value: 'form', label: 'Form View' },
              { value: 'json', label: 'JSON View' },
            ]}
          />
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
      {mode === 'form' ? (
        <div className="max-w-4xl">{children}</div>
      ) : (
        <div className="h-full max-w-4xl">
          <JsonEditor value={value} onChange={onChange} schema={schema} onError={setJsonError} />
        </div>
      )}
    </PageFrame>
  )
}
