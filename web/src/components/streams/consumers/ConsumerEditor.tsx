import type { ReactNode } from 'react'
import { Alert, Button, ClipboardIcon, SubmitButton, tabPanelProps } from '@/components/ui'
import { ConfigEditor, EditorModeTabs } from '@/components/common/ConfigEditor'
import { PageFrame } from '@/components/common/PageFrame'
import { useEditorErrors } from '@/components/common/useEditorErrors'
import { ConfigForm } from '@/components/common/forms/ConfigForm'
import { fieldKeys, fieldLabel, lockReason } from '@/components/common/forms/fields'
import type { EditorMode } from '@/stores/drafts/editorDrafts'
import type { ConsumerCreateRequest } from '@/types/management'
import { CONSUMER_FIELDS, CONSUMER_SECTIONS, consumerConfigSchema } from './consumerFields'
import { idleReason, withoutIdle, type ConsumerConfigIssue } from './consumerRules'

const EDITOR_TABS_PREFIX = 'consumer-editor'

/** A start sequence to begin with, once the policy asks for one. */
const startingSomewhere = (config: ConsumerCreateRequest): ConsumerCreateRequest =>
  config.deliver_policy === 'by_start_sequence' && config.opt_start_seq === undefined ? { ...config, opt_start_seq: 1 } : config

interface Props {
  title: string
  subtitle: string
  mode: EditorMode
  onModeChange: (mode: EditorMode) => void
  value: ConsumerCreateRequest
  onChange: (value: ConsumerCreateRequest) => void
  /** The settings the edit started from; null for a new consumer. */
  stored: ConsumerCreateRequest | null
  /** What NATS would refuse. */
  issues: ConsumerConfigIssue[]
  /** What NATS refused, and the field it was about. */
  refusals: ConsumerConfigIssue[]
  /** What NATS takes though it can hardly be meant. */
  warnings: string[]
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
}

export function ConsumerEditor({
  title,
  subtitle,
  mode,
  onModeChange,
  value,
  onChange,
  stored,
  issues,
  refusals,
  warnings,
  hasChanges,
  isSaving,
  notice,
  onTextBroken,
  brokenText,
  onBrokenText,
  onCancel,
  onShowDiff,
  onCreate,
}: Props) {
  const errors = useEditorErrors(onTextBroken)
  const isEditMode = stored !== null
  const [issue] = issues
  const blockedReason = errors.reason ?? (issue && `${fieldLabel(CONSUMER_FIELDS, issue.field)}: ${issue.message}`)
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
      <div className="mb-4 space-y-3 empty:hidden">
        {notice}
        {warnings.map((warning) => (
          <Alert key={warning} variant="warning" data-testid="consumer-warning">
            {warning}
          </Alert>
        ))}
      </div>
      <div className={mode === 'form' ? 'max-w-4xl' : 'h-full'}>
      <ConfigEditor
        mode={mode}
        value={value}
        onChange={onChange}
        schema={consumerConfigSchema}
        errors={errors}
        brokenText={brokenText}
        onBrokenText={onBrokenText}
        immutableFields={fieldKeys(CONSUMER_FIELDS).filter((key) => lockReason(CONSUMER_FIELDS[key], stored) !== undefined)}
        originalValue={stored}
      >
        <ConfigForm
          fields={CONSUMER_FIELDS}
          sections={CONSUMER_SECTIONS}
          value={value}
          onChange={(next) => onChange(withoutIdle(startingSomewhere(next)))}
          stored={stored}
          issues={[...issues, ...refusals]}
          open={['basic', 'delivery', 'ack']}
          refused={refusals[0]?.field}
          isHidden={(key) => key !== 'ack_wait' && idleReason(value, key) !== undefined}
          lockedReason={(key) => (key === 'ack_wait' ? idleReason(value, key) : undefined)}
        />
      </ConfigEditor>
      </div>
    </PageFrame>
  )
}
