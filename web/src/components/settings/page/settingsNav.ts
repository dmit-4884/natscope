import { localStore } from '@/utils/safeStorage'

const LAST_TAB_KEY = 'natscope:settings-tab'

/** The settings pages in the order of their tabs. */
export const SETTINGS_PAGES = [
  { tab: 'connections', label: 'Connections' },
  { tab: 'proto', label: 'Proto Files' },
  { tab: 'mappings', label: 'Mappings' },
  { tab: 'templates', label: 'Templates' },
  { tab: 'preferences', label: 'Preferences' },
  { tab: 'workspace', label: 'Workspace' },
] as const

export type SettingsTab = (typeof SETTINGS_PAGES)[number]['tab']

function isSettingsTab(value: unknown): value is SettingsTab {
  return SETTINGS_PAGES.some((page) => page.tab === value)
}

export function rememberSettingsTab(tab: string): void {
  if (isSettingsTab(tab)) localStore.set(LAST_TAB_KEY, tab)
}

/** The tab the settings open on. */
export function lastSettingsTab(): SettingsTab {
  const tab = localStore.get(LAST_TAB_KEY)
  return isSettingsTab(tab) ? tab : 'connections'
}
