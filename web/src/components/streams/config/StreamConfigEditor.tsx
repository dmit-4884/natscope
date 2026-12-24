import type { ReactNode } from 'react'
import { Button, tabPanelProps } from '@/components/ui'
import { ConfigEditor, EditorModeTabs } from '@/components/common/ConfigEditor'
import { useEditorErrors } from '@/components/common/useEditorErrors'
import type { EditorMode } from '@/stores/drafts/editorDrafts'
import { StreamFormFields } from '@/components/common/forms'
import { fieldKeys, fieldLabel, lockReason } from '@/components/common/forms/fields'
import type { StreamConfig } from '@/types/nats'
import { STREAM_FIELDS, streamConfigSchema } from './streamFields'
import type { StreamIssue } from './streamRules'

interface Props {
  editorMode: EditorMode
  onModeChange: (mode: EditorMode) => void
  value: StreamConfig
  onChange: (value: StreamConfig) => void
  /** The configuration the edit started from. */
  stored: StreamConfig
  /** What NATS would refuse. */
  issues: StreamIssue[]
  /** What NATS refused, and the field it was about. */
  refusals: StreamIssue[]
  isSaving: boolean
  hasChanges: boolean
  /** Shown above the form. */
  notice?: ReactNode
  /** Told whether the editor shows something that is no configuration, so that `value` lacks what was typed last. */
  onTextBroken: (isBroken: boolean) => void
  /** JSON with a mistake, kept in the draft while it is there. */
  brokenText: string | null
  onBrokenText: (text: string | null) => void
  onCancel: () => void
  onSave: () => void
}

const EDITOR_TABS_PREFIX = 'stream-config-editor'

export function StreamConfigEditor({
  editorMode,
  onModeChange,
  value,
  onChange,
  stored,
  issues,
  refusals,
  isSaving,
  hasChanges,
  notice,
  onTextBroken,
  brokenText,
  onBrokenText,
  onCancel,
  onSave,
}: Props) {
  const errors = useEditorErrors(onTextBroken)
  const [issue] = issues
  const blocked = errors.reason ?? (issue && `${fieldLabel(STREAM_FIELDS, issue.field)}: ${issue.message}`)
  return (
    <>
      <div className="flex items-center justify-between px-4 py-2 border-b bg-surface-secondary shrink-0 gap-3">
        <EditorModeTabs idPrefix={EDITOR_TABS_PREFIX} mode={editorMode} onChange={onModeChange} errors={errors} />
        <div className="flex items-center gap-2">
          {blocked && (
            <span className="text-xs text-status-warning-text" data-testid="save-blocked-reason">
              {blocked}
            </span>
          )}
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button size="sm" onClick={onSave} disabled={isSaving || !hasChanges || !!blocked}>
            {isSaving ? 'Saving...' : 'Save Changes'}
          </Button>
        </div>
      </div>
      <div className="px-4 pt-4 empty:hidden">{notice}</div>
      <div
        {...tabPanelProps(EDITOR_TABS_PREFIX, editorMode)}
        // The JSON view fills the rest of the page; the text area scrolls on its own.
        className={editorMode === 'form' ? 'max-w-4xl p-4' : 'flex-1 flex flex-col min-h-0 w-full px-4 pb-4 pt-3'}
      >
        <ConfigEditor
          mode={editorMode}
          value={value}
          onChange={onChange}
          schema={streamConfigSchema}
          errors={errors}
          brokenText={brokenText}
          onBrokenText={onBrokenText}
          immutableFields={fieldKeys(STREAM_FIELDS).filter((key) => lockReason(STREAM_FIELDS[key], stored) !== undefined)}
          originalValue={stored}
        >
          <StreamFormFields value={value} onChange={onChange} stored={stored} issues={[...issues, ...refusals]} refused={refusals[0]?.field} />
        </ConfigEditor>
      </div>
    </>
  )
}
