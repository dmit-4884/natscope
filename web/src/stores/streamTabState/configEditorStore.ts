import type { StreamCreateRequest } from '@/types/management'
import type { EditorMode } from './consumerEditorStore'
import { createStreamScopedStore, type StreamScope } from './index'

/** Persisted Stream Config-tab state (survives navigation). */
interface ConfigEditorEntry {
  isEditing: boolean
  editorMode: EditorMode
  formDraft: StreamCreateRequest | null
  /** The config the edit started from; the difference to the draft is what the user changed. */
  formBase: StreamCreateRequest | null
}

const DEFAULTS: ConfigEditorEntry = {
  isEditing: false,
  editorMode: 'form',
  formDraft: null,
  formBase: null,
}

const configEditorStore = createStreamScopedStore<ConfigEditorEntry>({
  name: 'config-editor',
  defaults: DEFAULTS,
  version: 1,
})

export function useConfigEditorEntry(scope: StreamScope) {
  return configEditorStore.useEntry(scope)
}

/** Drop every entry (e.g. on logout). */
export function clearAllConfigEditor(): void {
  configEditorStore.clearAll()
}
