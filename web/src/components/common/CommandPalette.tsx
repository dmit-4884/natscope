import { useState, useCallback, useMemo } from 'react'
import { Command } from 'cmdk'
import { useHotkeys } from 'react-hotkeys-hook'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { clearActiveConnection, useActiveConnection } from '@/contexts/connection'
import { kvKeys } from '@/contexts/kv'
import { objectKeys } from '@/contexts/objects'
import { useDisplayPreferences, useUpdateSettings } from '@/contexts/settings'
import { isRegularStreamName, streamKeys } from '@/contexts/streams'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { useDialogA11y } from '@/hooks/useDialogA11y'
import { SETTINGS_PAGES, rememberSettingsReturn } from '@/components/settings/page/settingsNav'
import { resetAllStores } from '@/stores/resetAllStores'
import { usePreferencesStore } from '@/stores/preferencesStore'
import type { KVBucketInfo, ObjectBucketInfo } from '@/types/management'
import { bucketPath } from '@/utils/bucketPath'
import { useLeave } from './unsavedChanges'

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
  const leave = useLeave()
  const queryClient = useQueryClient()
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

  const { connectionId } = useActiveConnection()
  const resourceCommands = useMemo<CommandItem[]>(() => {
    if (!open || !connectionId) return []
    const out: CommandItem[] = []
    const streamNames = queryClient.getQueryData<string[]>(streamKeys.names(connectionId)) ?? []
    for (const name of streamNames.filter(isRegularStreamName)) {
      out.push({
        id: `stream-${name}`,
        label: `Stream: ${name}`,
        group: 'Resources',
        action: () => navigate(`/streams/${encodeURIComponent(name)}/messages`),
      })
    }
    const kvBuckets = queryClient.getQueryData<KVBucketInfo[]>(kvKeys.buckets(connectionId))
    const kvBucketNames = new Set<string>((kvBuckets ?? []).map((b) => b.bucket))
    for (const name of streamNames) {
      if (name.startsWith('KV_')) kvBucketNames.add(name.slice('KV_'.length))
    }
    for (const name of kvBucketNames) {
      out.push({
        id: `kv-${name}`,
        label: `KV bucket: ${name}`,
        group: 'Resources',
        action: () => navigate(bucketPath('kv', name)),
      })
    }
    const objBuckets = queryClient.getQueryData<ObjectBucketInfo[]>(objectKeys.buckets(connectionId))
    const objBucketNames = new Set<string>((objBuckets ?? []).map((b) => b.bucket))
    for (const name of streamNames) {
      if (name.startsWith('OBJ_')) objBucketNames.add(name.slice('OBJ_'.length))
    }
    for (const name of objBucketNames) {
      out.push({
        id: `obj-${name}`,
        label: `Object bucket: ${name}`,
        group: 'Resources',
        action: () => navigate(bucketPath('objects', name)),
      })
    }
    return out
  }, [open, connectionId, queryClient, navigate])

  const commands: CommandItem[] = [
    {
      id: 'go-streams',
      label: 'Go to Streams',
      group: 'Navigation',
      action: () => navigate('/streams'),
    },
    {
      id: 'go-kv',
      label: 'Go to KV Stores',
      group: 'Navigation',
      action: () => navigate('/kv'),
    },
    {
      id: 'go-objects',
      label: 'Go to Object Stores',
      group: 'Navigation',
      action: () => navigate('/objects'),
    },
    {
      id: 'go-consumers',
      label: 'Go to Consumers',
      group: 'Navigation',
      action: () => navigate('/consumers'),
    },
    {
      id: 'go-request',
      label: 'Go to Request / Reply',
      group: 'Navigation',
      action: () => navigate('/request'),
    },
    {
      id: 'go-subscribe',
      label: 'Go to Subscribe',
      group: 'Navigation',
      action: () => navigate('/subscribe'),
    },
    {
      id: 'go-services',
      label: 'Go to Services',
      group: 'Navigation',
      action: () => navigate('/services'),
    },
    ...SETTINGS_PAGES.map(({ tab, label }) => ({
      id: `settings-${tab}`,
      label: `Settings: ${label}`,
      group: 'Settings',
      action: () => {
        rememberSettingsReturn(window.location.pathname + window.location.search)
        navigate(`/settings/${tab}`)
      },
    })),
    {
      id: 'toggle-density',
      label: 'Toggle Density',
      group: 'Preferences',
      action: () =>
        updateSettings({ display: { density: density === 'compact' ? 'comfortable' : 'compact' } }),
    },
    {
      id: 'disconnect',
      label: 'Disconnect',
      group: 'Connection',
      action: () =>
        leave(() => {
          clearActiveConnection()
          resetAllStores()
          const filter = { queryKey: [CONNECTION_QUERY_PREFIX] }
          void queryClient.cancelQueries(filter).then(() => {
            queryClient.removeQueries(filter)
          })
          navigate('/', { replace: true })
        }),
    },
  ]

  const inGroup = (group: string) => commands.filter((c) => c.group === group)
  const recentItems = recentCommands
    .map((id) => commands.find((c) => c.id === id))
    .filter(Boolean) as CommandItem[]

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
              No results found.
            </Command.Empty>

            <PaletteGroup heading="Recent" items={recentItems} onRun={runCommand} recent />
            <PaletteGroup heading="Navigation" items={inGroup('Navigation')} onRun={runCommand} />
            <PaletteGroup heading="Resources" items={resourceCommands} onRun={runCommand} labelClassName="font-mono truncate" />
            <PaletteGroup heading="Settings" items={inGroup('Settings')} onRun={runCommand} />
            <PaletteGroup heading="Preferences" items={inGroup('Preferences')} onRun={runCommand} />
            <PaletteGroup heading="Connection" items={inGroup('Connection')} onRun={runCommand} labelClassName="text-status-error-text" />
          </Command.List>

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
