import { useState, type ReactNode } from 'react'
import { Button, JsonEditor, ClipboardIcon, SubmitButton, Tabs, tabPanelProps } from '@/components/ui'
import { PageFrame } from '@/components/common/PageFrame'
import { ConsumerFormFields } from '@/components/common/forms'
import { consumerConfigSchema } from '@/components/common/forms/configSchemas'
import type { EditorMode } from '@/stores/drafts/editorDrafts'
import type { ConsumerCreateRequest } from '@/types/management'
import { CONSUMER_IMMUTABLE_FIELDS } from '@/types/management'
import { consumerNameError } from './consumerUtils'

const EDITOR_TABS_PREFIX = 'consumer-editor'

interface Props {
  title: string
  subtitle: string
  mode: EditorMode
  onModeChange: (mode: EditorMode) => void
  value: ConsumerCreateRequest
  onChange: (value: ConsumerCreateRequest) => void
  originalValue?: ConsumerCreateRequest | null
  isEditMode: boolean
  hasChanges?: boolean
  isSaving: boolean
  /** Shown above the form. */
  notice?: ReactNode
  onCancel: () => void
  onShowDiff?: () => void
  onCreate?: () => Promise<void>
  priorityUnsupportedReason?: string
  prioritizedUnsupportedReason?: string
}

export function ConsumerEditor({
  title,
  subtitle,
  mode,
  onModeChange,
  value,
  onChange,
  originalValue,
  isEditMode,
  hasChanges,
  isSaving,
  notice,
  onCancel,
  onShowDiff,
  onCreate,
  priorityUnsupportedReason,
  prioritizedUnsupportedReason,
}: Props) {
  const [jsonError, setJsonError] = useState<string | null>(null)
  const blockedReason = jsonError ? 'Fix the JSON first.' : !isEditMode ? consumerNameError(value.name) : undefined
  const blockedNote = blockedReason && (
    <p className="mr-auto min-w-0 text-sm text-content-secondary" data-testid="consumer-blocked-reason">
      {blockedReason}
    </p>
  )

  return (
    <PageFrame
      header={
        <>
          <div className="p-4 border-b bg-surface-secondary">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="truncate font-semibold text-content-primary" title={title}>{title}</h2>
                <p className="text-sm text-content-tertiary mt-1">{subtitle}</p>
              </div>
              {isEditMode && onShowDiff && (
                <div className="flex flex-wrap items-center gap-2">
                  {blockedNote}
                  <Button variant="secondary" size="sm" onClick={onCancel}>
                    Cancel
                  </Button>
                  {hasChanges && !blockedReason && (
                    <Button variant="secondary" size="sm" onClick={onShowDiff}>
                      <ClipboardIcon className="w-4 h-4 mr-1.5" />
                      Show Diff
                    </Button>
                  )}
                  <Button size="sm" onClick={onShowDiff} disabled={isSaving || !hasChanges || !!blockedReason}>
                    {isSaving ? 'Saving...' : 'Save Changes'}
                  </Button>
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center justify-between p-3 border-b bg-surface-secondary">
            <Tabs
              variant="pills"
              label="Editor mode"
              idPrefix={EDITOR_TABS_PREFIX}
              className="w-fit"
              value={mode}
              onChange={(next) => onModeChange(next as EditorMode)}
              tabs={[
                { value: 'form', label: 'Form View' },
                { value: 'json', label: 'JSON View' },
              ]}
            />
          </div>
        </>
      }
      bodyProps={{ ...tabPanelProps(EDITOR_TABS_PREFIX, mode), className: 'p-4' }}
      footer={
        !isEditMode &&
        onCreate && (
          <div className="flex items-center justify-end gap-2">
            {blockedNote}
            <Button variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
            <SubmitButton onSubmit={onCreate} loading={isSaving} disabled={!!blockedReason}>
              Create Consumer
            </SubmitButton>
          </div>
        )
      }
    >
      <div className="mb-4 empty:hidden">{notice}</div>
      {mode === 'form' ? (
        <ConsumerFormFields
          value={value}
          onChange={onChange}
          isEditMode={isEditMode}
          immutableFields={isEditMode ? (CONSUMER_IMMUTABLE_FIELDS as unknown as string[]) : undefined}
          priorityUnsupportedReason={priorityUnsupportedReason}
          prioritizedUnsupportedReason={prioritizedUnsupportedReason}
        />
      ) : (
        <JsonEditor
          value={value}
          onChange={onChange}
          schema={consumerConfigSchema}
          onError={setJsonError}
          immutableFields={isEditMode ? CONSUMER_IMMUTABLE_FIELDS : undefined}
          originalValue={originalValue}
        />
      )}
    </PageFrame>
  )
}
