import { useState, useCallback, useMemo } from 'react'
import { Command } from 'cmdk'
import { useHotkeys } from 'react-hotkeys-hook'
import { useNavigate } from 'react-router-dom'
import { leaveConnection, useConnectionId, useConnectionPaths, useSettingsPaths } from '@/contexts/connection'
import { getErrorMessage } from '@/api/errors'
import { useObjectBuckets } from '@/contexts/objects'
import { useDisplayPreferences, useUpdateSettings } from '@/contexts/settings'
import { isRegularStreamName, useStreamNames } from '@/contexts/streams'
import { useDialogA11y } from '@/hooks/useDialogA11y'
import { Button } from '@/components/ui'
import { SETTINGS_PAGES } from '@/components/settings/page/settingsNav'
import { usePreferencesStore } from '@/stores/preferencesStore'
import { CHOOSE_CONNECTION, HOME_PATH } from '@/utils/paths'

const SHOWN_RECENT_COMMANDS = 5

interface CommandItem {
  id: string
  label: string
  group: string
  action: () => void
  shortcut?: string
}

interface PaletteGroupProps {
  heading: string
  items: CommandItem[]
  onRun: (id: string, action: () => void) => void
  /** Commands run before; they are listed a second time, so their search value differs. */
  recent?: boolean
  labelClassName?: string
}

function PaletteGroup({ heading, items, onRun, recent = false, labelClassName }: PaletteGroupProps) {
  if (items.length === 0) return null
  return (
    <Command.Group
      heading={heading}
      className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-content-tertiary"
    >
      {items.map((cmd) => (
        <Command.Item
          key={cmd.id}
          value={recent ? `recent ${cmd.label}` : cmd.label}
          onSelect={() => onRun(cmd.id, cmd.action)}
          className="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 rounded-lg cursor-pointer data-[selected=true]:bg-surface-tertiary"
        >
          {recent && <span className="text-content-tertiary text-xs">&#8635;</span>}
          <span className={labelClassName}>{cmd.label}</span>
        </Command.Item>
      ))}
    </Command.Group>
  )
}

export default function CommandPalette() {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const density = useDisplayPreferences().density
  const { mutate: updateSettings } = useUpdateSettings()
  const recentCommands = usePreferencesStore((s) => s.recentCommands)
  const addRecentCommand = usePreferencesStore((s) => s.addRecentCommand)

  // Works from a field or an editor too, but does not open over another dialog.
  useHotkeys(
    'mod+k',
    (e) => {
      e.preventDefault()
      setOpen((prev) => !prev && !document.querySelector('[role="dialog"][aria-modal="true"]'))
    },
    { enableOnFormTags: true, enableOnContentEditable: true },
  )

  const handleClose = useCallback(() => setOpen(false), [])
  const { dialogRef, onKeyDown } = useDialogA11y<HTMLDivElement>(open, handleClose)

  const runCommand = useCallback(
    (id: string, action: () => void) => {
      addRecentCommand(id)
      action()
      setOpen(false)
    },
    [addRecentCommand]
  )

  const connectionId = useConnectionId()
  const paths = useConnectionPaths()
  const settingsPaths = useSettingsPaths()
  const wanted = open ? connectionId : null
  const streams = useStreamNames(wanted)
  const objectBuckets = useObjectBuckets(wanted ?? undefined)
  const loadingResources = streams.isLoading || objectBuckets.isLoading
  const unlisted = streams.isError ? { what: 'Streams and buckets', ...streams } : objectBuckets.isError ? { what: 'Object buckets', ...objectBuckets } : null

  const resourceCommands = useMemo<CommandItem[]>(() => {
    const resource = (kind: string, label: string, names: Iterable<string>, to: (name: string) => string): CommandItem[] =>
      [...names].map((name) => ({
        id: `${kind}-${name}`,
        label: `${label}: ${name}`,
        group: 'Resources',
        action: () => navigate(to(name)),
      }))
    const streamNames = streams.data ?? []
    // Every bucket is a stream behind the scenes, and the names of the streams come first.
    const named = (prefix: string) => streamNames.filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length))
    return [
      ...resource('stream', 'Stream', streamNames.filter(isRegularStreamName), (name) => paths.stream(name)),
      ...resource('kv', 'KV bucket', named('KV_'), paths.kvBucket),
      ...resource(
        'obj',
        'Object bucket',
        new Set([...named('OBJ_'), ...(objectBuckets.data ?? []).map((b) => b.bucket)]),
        paths.objectBucket,
      ),
    ]
  }, [streams.data, objectBuckets.data, paths, navigate])

  const go = (id: string, label: string, to: string): CommandItem => ({
    id,
    label: `Go to ${label}`,
    group: 'Navigation',
    action: () => navigate(to),
  })

  const connectionCommands: CommandItem[] = connectionId
    ? [
        go('go-streams', 'Streams', paths.streams),
        go('go-kv', 'KV Stores', paths.kvBuckets),
        go('go-objects', 'Object Stores', paths.objectBuckets),
        go('go-consumers', 'Consumers', paths.consumers),
        go('go-bookmarks', 'Bookmarks', paths.bookmarks()),
        go('go-request', 'Request / Reply', paths.request),
        go('go-subscribe', 'Subscribe', paths.subscribe),
        go('go-services', 'Services', paths.services),
        {
          id: 'disconnect',
          label: 'Disconnect',
          group: 'Connection',
          action: () => {
            leaveConnection(connectionId)
            navigate(HOME_PATH, { state: CHOOSE_CONNECTION })
          },
        },
      ]
    : []

  const commands: CommandItem[] = [
    ...connectionCommands,
    ...SETTINGS_PAGES.map(({ tab, label }) => ({
      id: `settings-${tab}`,
      label: `Settings: ${label}`,
      group: 'Settings',
      action: () => navigate(settingsPaths.tab(tab)),
    })),
    {
      id: 'toggle-density',
      label: 'Toggle Density',
      group: 'Preferences',
      action: () =>
        updateSettings({ display: { density: density === 'compact' ? 'comfortable' : 'compact' } }),
    },
  ]

  const inGroup = (group: string) => commands.filter((c) => c.group === group)
  // More are remembered than shown: a stream of another connection has no command here.
  const recentItems = recentCommands
    .map((id) => commands.find((c) => c.id === id) ?? resourceCommands.find((c) => c.id === id))
    .filter((command) => command !== undefined)
    .slice(0, SHOWN_RECENT_COMMANDS)

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50">
      {/* Overlay */}
      <div
        className="fixed inset-0 bg-black/50"
        onClick={() => setOpen(false)}
      />

      {/* Dialog */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="fixed top-[20%] left-1/2 -translate-x-1/2 w-full max-w-lg focus:outline-none"
      >
        <Command
          className="bg-surface-primary rounded-xl shadow-xl border border-border overflow-hidden"
          label="Command Palette"
        >
          <Command.Input
            placeholder="Type a command or search..."
            className="w-full px-4 py-3 text-sm border-b border-border outline-none placeholder-content-muted"
          />

          <Command.List className="max-h-80 overflow-y-auto p-2">
            <Command.Empty className="px-4 py-8 text-sm text-content-tertiary text-center">
              {loadingResources ? 'Loading streams and buckets…' : unlisted ? 'Nothing found among what is listed.' : 'No results found.'}
            </Command.Empty>

            <PaletteGroup heading="Recent" items={recentItems} onRun={runCommand} recent />
            <PaletteGroup heading="Navigation" items={inGroup('Navigation')} onRun={runCommand} />
            <PaletteGroup heading="Resources" items={resourceCommands} onRun={runCommand} labelClassName="font-mono truncate" />
            <PaletteGroup heading="Settings" items={inGroup('Settings')} onRun={runCommand} />
            <PaletteGroup heading="Preferences" items={inGroup('Preferences')} onRun={runCommand} />
            <PaletteGroup heading="Connection" items={inGroup('Connection')} onRun={runCommand} labelClassName="text-status-error-text" />
          </Command.List>

          {unlisted && (
            <div role="alert" className="border-t border-border px-4 py-2 flex items-center justify-between gap-3 text-xs text-status-error-text">
              <span className="min-w-0 break-words">
                {unlisted.what} are not listed: {getErrorMessage(unlisted.error)}
              </span>
              <Button size="sm" variant="secondary" loading={unlisted.isFetching} onClick={() => void unlisted.refetch()}>
                Retry
              </Button>
            </div>
          )}

          <div className="border-t border-border px-4 py-2 flex items-center justify-between text-xs text-content-muted">
            <div className="flex items-center gap-2">
              <span>Navigate</span>
              <kbd className="px-1.5 py-0.5 bg-surface-tertiary rounded text-2xs font-mono">&#8593;&#8595;</kbd>
            </div>
            <div className="flex items-center gap-2">
              <span>Select</span>
              <kbd className="px-1.5 py-0.5 bg-surface-tertiary rounded text-2xs font-mono">&#9166;</kbd>
            </div>
            <div className="flex items-center gap-2">
              <span>Close</span>
              <kbd className="px-1.5 py-0.5 bg-surface-tertiary rounded text-2xs font-mono">Esc</kbd>
            </div>
          </div>
        </Command>
      </div>
    </div>
  )
}
