import type { ReactNode } from 'react'
import { Button, tabPanelProps } from '@/components/ui'
import { ConfigEditor, EditorModeTabs } from '@/components/common/ConfigEditor'
import { useEditorErrors } from '@/components/common/useEditorErrors'
import type { EditorMode } from '@/stores/drafts/editorDrafts'
import { StreamFormFields } from '@/components/common/forms'
import { streamConfigSchema } from '@/components/common/forms/configSchemas'
import type { StreamCreateRequest } from '@/types/management'
import { getStreamUpdateLockedKeys } from './streamFieldDefinitions'

interface Props {
  editorMode: EditorMode
  onModeChange: (mode: EditorMode) => void
  value: StreamCreateRequest
  onChange: (value: StreamCreateRequest) => void
  originalValue: StreamCreateRequest | null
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
const LOCKED_UPDATE_KEYS = getStreamUpdateLockedKeys()

export function StreamConfigEditor({
  editorMode,
  onModeChange,
  value,
  onChange,
  originalValue,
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
  return (
    <>
      <div className="flex items-center justify-between px-4 py-2 border-b bg-surface-secondary shrink-0 gap-3">
        <EditorModeTabs idPrefix={EDITOR_TABS_PREFIX} mode={editorMode} onChange={onModeChange} errors={errors} />
        <div className="flex items-center gap-2">
          <span className="text-xs text-content-tertiary hidden sm:inline">
            Some fields cannot be changed after creation.
          </span>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          {errors.reason && (
            <span className="text-xs text-status-warning-text" data-testid="save-blocked-reason">
              {errors.reason}
            </span>
          )}
          <Button size="sm" onClick={onSave} disabled={isSaving || !hasChanges || !!errors.reason}>
            {isSaving ? 'Saving...' : 'Save Changes'}
          </Button>
        </div>
      </div>
      <div className="px-4 pt-4 empty:hidden">{notice}</div>
      <div
        {...tabPanelProps(EDITOR_TABS_PREFIX, editorMode)}
        // The JSON view fills the rest of the page; the text area scrolls on its own.
        className={editorMode === 'form' ? 'p-4' : 'flex-1 flex flex-col min-h-0 w-full px-4 pb-4 pt-3'}
      >
        <ConfigEditor
          mode={editorMode}
          value={value}
          onChange={onChange}
          schema={streamConfigSchema}
          errors={errors}
          brokenText={brokenText}
          onBrokenText={onBrokenText}
          immutableFields={LOCKED_UPDATE_KEYS}
          originalValue={originalValue}
        >
          <StreamFormFields value={value} onChange={onChange} isEditMode originalValue={originalValue} />
        </ConfigEditor>
      </div>
    </>
  )
}
