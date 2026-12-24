import type { ReactNode } from 'react'
import { Button, ClipboardIcon, SubmitButton, tabPanelProps } from '@/components/ui'
import { ConfigEditor, EditorModeTabs } from '@/components/common/ConfigEditor'
import { PageFrame } from '@/components/common/PageFrame'
import { useEditorErrors } from '@/components/common/useEditorErrors'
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
  /** Told whether the editor shows something that is no configuration, so that `value` lacks what was typed last. */
  onTextBroken?: (isBroken: boolean) => void
  /** JSON with a mistake, kept in the draft while it is there. */
  brokenText: string | null
  onBrokenText: (text: string | null) => void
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
  onTextBroken,
  brokenText,
  onBrokenText,
  onCancel,
  onShowDiff,
  onCreate,
  priorityUnsupportedReason,
  prioritizedUnsupportedReason,
}: Props) {
  const errors = useEditorErrors(onTextBroken)
  const blockedReason = errors.reason ?? (isEditMode ? undefined : consumerNameError(value.name))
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
            <EditorModeTabs idPrefix={EDITOR_TABS_PREFIX} mode={mode} onChange={onModeChange} errors={errors} />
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
      <div className={mode === 'form' ? 'max-w-4xl' : 'h-full'}>
      <ConfigEditor
        mode={mode}
        value={value}
        onChange={onChange}
        schema={consumerConfigSchema}
        errors={errors}
        brokenText={brokenText}
        onBrokenText={onBrokenText}
        immutableFields={isEditMode ? CONSUMER_IMMUTABLE_FIELDS : undefined}
        originalValue={originalValue}
      >
        <ConsumerFormFields
          value={value}
          onChange={onChange}
          isEditMode={isEditMode}
          priorityUnsupportedReason={priorityUnsupportedReason}
          prioritizedUnsupportedReason={prioritizedUnsupportedReason}
        />
      </ConfigEditor>
      </div>
    </PageFrame>
  )
}
