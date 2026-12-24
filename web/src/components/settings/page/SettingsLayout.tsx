import { useEffect, useRef, type ComponentType } from 'react'
import { NavLink, Outlet, useLocation, useNavigate, useOutletContext } from 'react-router-dom'
import type { ConnectionOutletContext } from '@/components/common/ConnectedLayout'
import { CloseIcon, BoltIcon, DocumentIcon, CopyIcon } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import { tabPage, useConnectionId, useSettingsPaths } from '@/contexts/connection'
import { CHOOSE_CONNECTION, HOME_PATH, settingsTabOf } from '@/utils/paths'
import { rememberSettingsTab, SETTINGS_PAGES, type SettingsTab } from './settingsNav'

function MappingsIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
    </svg>
  )
}

function PreferencesIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  )
}

function WorkspaceIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M4 7v10a2 2 0 002 2h12a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H6a2 2 0 00-2 2z" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M12 11v5m0 0l-2-2m2 2l2-2" />
    </svg>
  )
}

const TAB_ICONS: Record<SettingsTab, ComponentType<{ className?: string }>> = {
  connections: BoltIcon,
  proto: DocumentIcon,
  mappings: MappingsIcon,
  templates: CopyIcon,
  preferences: PreferencesIcon,
  workspace: WorkspaceIcon,
}

export default function SettingsLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const connectionId = useConnectionId()
  const settingsPaths = useSettingsPaths()
  // A nested outlet does not pass the context of its parent on.
  const parentCtx = useOutletContext<ConnectionOutletContext | undefined>()

  const tabsRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const tabs = tabsRef.current
    const active = tabs?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!tabs || !active) return
    // Not scrollIntoView: the browser would take the tab for the place the next Tab key goes on from.
    const start = active.offsetLeft - tabs.offsetLeft
    if (start < tabs.scrollLeft || start + active.offsetWidth > tabs.scrollLeft + tabs.clientWidth) {
      tabs.scrollLeft = start - (tabs.clientWidth - active.offsetWidth) / 2
    }
  }, [location.pathname])

  // The next visit starts on the same tab, whichever way it was opened.
  useEffect(() => rememberSettingsTab(settingsTabOf(location.pathname)), [location.pathname])

  const handleClose = () => {
    const page = tabPage(connectionId)
    if (page) navigate(page)
    else navigate(HOME_PATH, { state: CHOOSE_CONNECTION })
  }

  return (
    <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-surface-secondary">
      {/* On a narrow screen the tabs scroll sideways; the way out stays. */}
      <nav aria-label="Settings" className="shrink-0 bg-surface-primary border-b border-border px-2 sm:px-4">
        <div className="flex items-center gap-1">
          <Tooltip content="Close settings">
            <button
              type="button"
              onClick={handleClose}
              className="mr-1 p-1.5 shrink-0 text-content-muted hover:text-gray-700 hover:bg-surface-tertiary rounded transition-colors"
              aria-label="Close settings"
            >
              <CloseIcon className="w-4 h-4" />
            </button>
          </Tooltip>
          <div className="h-5 w-px bg-surface-hover mr-1 shrink-0" />
          <div ref={tabsRef} className="flex items-center gap-1 min-w-0 overflow-x-auto overflow-y-hidden">
            {SETTINGS_PAGES.map(({ tab, label }) => {
              const Icon = TAB_ICONS[tab]
              return (
                <NavLink
                  key={tab}
                  to={settingsPaths.tab(tab)}
                  end={false}
                  className={({ isActive }) =>
                    `group relative flex items-center gap-2 px-3 h-11 shrink-0 whitespace-nowrap text-sm font-medium transition-colors border-b-2 -mb-px ${
                      isActive
                        ? 'border-accent text-accent-text'
                        : 'border-transparent text-content-secondary hover:text-content-primary hover:border-border-strong'
                    }`
                  }
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{label}</span>
                </NavLink>
              )
            })}
          </div>
        </div>
      </nav>

      {/* Section content */}
      <div className="flex-1 min-h-0 flex flex-col">
        <Outlet context={parentCtx} />
      </div>
    </div>
  )
}
