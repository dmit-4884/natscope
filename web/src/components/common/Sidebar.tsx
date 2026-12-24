import { useCallback, useEffect, useMemo } from 'react'
import { Link, useNavigate, useParams, useLocation } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { useDialogA11y } from '@/hooks/useDialogA11y'
import { useCompactLayout } from '@/hooks/useMediaQuery'
import { usePreferencesStore } from '@/stores/preferencesStore'
import { useSidebarUiStore } from '@/stores/sidebarUiStore'
import { useConnectionPolicy } from '@/contexts/connection'
import { connectionPaths, isInSection, type ConnectionPaths } from '@/utils/paths'
import { PlusIcon, ServicesIcon, SignalIcon, StarIcon, SwitchHorizontalIcon, UsersIcon } from '@/components/ui'
import { useSubscribeStatus, type SubscribeStatus } from '../subscribe/subscribeSession'
import StreamList from '../streams/StreamList'
import KVList from '../kv/KVList'
import ObjectList from '../objects/ObjectList'
import CollapsibleSection from './CollapsibleSection'
import Tooltip from './Tooltip'

function CreateLink({ to, label }: { to: string; label: string }) {
  const { readOnly } = useConnectionPolicy()
  if (readOnly) return null
  return (
    <Tooltip content={label}>
      <Link
        to={to}
        aria-label={label}
        className="flex items-center justify-center px-2 py-2 text-content-muted hover:text-accent hover:bg-accent-light transition-colors"
      >
        <PlusIcon className="w-4 h-4" />
      </Link>
    </Tooltip>
  )
}

interface SidebarProps {
  connectionId: string
  /** Settings have their own navigation, so only the compact drawer is offered there. */
  drawerOnly?: boolean
}

interface PageEntry {
  to: string
  label: string
  icon: React.ReactNode
}

const pageEntries = (paths: ConnectionPaths): PageEntry[] => [
  { to: paths.consumers, label: 'Consumers', icon: <UsersIcon /> },
  { to: paths.bookmarks(), label: 'Bookmarks', icon: <StarIcon className="w-4 h-4" /> },
  { to: paths.request, label: 'Request / Reply', icon: <SwitchHorizontalIcon /> },
  { to: paths.subscribe, label: 'Subscribe', icon: <SignalIcon /> },
  { to: paths.services, label: 'Services', icon: <ServicesIcon /> },
]

type Listening = Extract<SubscribeStatus, 'live' | 'connecting'> | null

const LISTENING_TEXT: Record<NonNullable<Listening>, string> = {
  live: 'Subscription is running',
  connecting: 'Subscription is reconnecting',
}

function ListeningDot({ state, className }: { state: NonNullable<Listening>; className?: string }) {
  const color = state === 'live' ? 'bg-status-success-border' : 'bg-status-warning-border'
  return <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full animate-pulse ${color} ${className ?? ''}`} />
}

interface PageEntryProps {
  entry: PageEntry
  active: boolean
  listening: Listening
}

function RailButton({ entry, active, listening, onClick }: PageEntryProps & { onClick: () => void }) {
  return (
    <Tooltip content={listening ? `${entry.label} · ${LISTENING_TEXT[listening]}` : entry.label}>
      <button
        type="button"
        onClick={onClick}
        className={`relative p-1.5 rounded transition-colors ${
          active ? 'text-accent bg-accent-muted/70' : 'text-content-tertiary hover:text-content-primary hover:bg-surface-hover/60'
        }`}
        aria-label={listening ? `${entry.label}, ${LISTENING_TEXT[listening].toLowerCase()}` : entry.label}
        aria-current={active ? 'page' : undefined}
      >
        {entry.icon}
        {listening && <ListeningDot state={listening} className="absolute top-1 right-1" />}
      </button>
    </Tooltip>
  )
}

function PageLink({ entry, active, listening }: PageEntryProps) {
  return (
    <Link
      to={entry.to}
      aria-current={active ? 'page' : undefined}
      className={`flex items-center gap-2 px-3 py-2 border-b border-border transition-colors ${
        active ? 'bg-accent-light text-accent-text' : 'bg-surface-secondary text-gray-700 hover:bg-surface-tertiary'
      }`}
    >
      {entry.icon}
      <span className="text-xs font-semibold uppercase tracking-wide">{entry.label}</span>
      {listening && (
        <Tooltip content={LISTENING_TEXT[listening]}>
          <span className="ml-auto flex items-center p-1" data-testid="subscribe-listening" data-state={listening}>
            <ListeningDot state={listening} />
            <span className="sr-only">{LISTENING_TEXT[listening]}</span>
          </span>
        </Tooltip>
      )}
    </Link>
  )
}

export const SIDEBAR_PANEL_ID = 'main-sidebar'

const STREAMS_ICON = (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
  </svg>
)
const KV_ICON = (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4" />
  </svg>
)
const OBJECTS_ICON = (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
  </svg>
)

export default function Sidebar({ connectionId, drawerOnly = false }: SidebarProps) {
  const { streamName } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  // Collapse toggled from CompactHeader; persisted in preferences so it
  // survives reloads. Compact screens open the panel as a drawer instead.
  const compact = useCompactLayout()
  const collapsed = usePreferencesStore((s) => s.isPanelCollapsed(SIDEBAR_PANEL_ID))
  const drawerOpen = useSidebarUiStore((s) => s.drawerOpen)
  const setDrawerOpen = useSidebarUiStore((s) => s.setDrawerOpen)
  const closeDrawer = useCallback(() => setDrawerOpen(false), [setDrawerOpen])
  const showDrawer = compact && drawerOpen
  const { dialogRef, onKeyDown } = useDialogA11y<HTMLDivElement>(showDrawer, closeDrawer)

  useEffect(() => closeDrawer, [compact, location.pathname, closeDrawer])

  const invalidateStreams = useCallback(() => {
    queryClient.invalidateQueries({
      queryKey: [CONNECTION_QUERY_PREFIX, connectionId, 'streams'],
    })
  }, [queryClient, connectionId])

  const invalidateObjects = useCallback(() => {
    queryClient.invalidateQueries({
      queryKey: [CONNECTION_QUERY_PREFIX, connectionId, 'objects', 'buckets'],
    })
  }, [queryClient, connectionId])

  const paths = useMemo(() => connectionPaths(connectionId), [connectionId])
  const entries = pageEntries(paths)
  const isStreams = isInSection(location.pathname, paths.streams) && !!streamName
  const isKV = isInSection(location.pathname, paths.kvBuckets)
  const isObjects = isInSection(location.pathname, paths.objectBuckets)
  const isPage = (entry: PageEntry) => isInSection(location.pathname, entry.to)
  const subscribeStatus = useSubscribeStatus()
  const isListening = (entry: PageEntry): Listening =>
    entry.to === paths.subscribe && (subscribeStatus === 'live' || subscribeStatus === 'connecting') ? subscribeStatus : null

  // Mini-rail mode: narrow strip of section icons that navigate on click.
  const rail = (
    <nav
      className={`w-10 bg-surface-secondary border-r border-border flex-col items-center py-1.5 gap-0.5 shrink-0 ${compact ? 'hidden sm:flex' : 'flex'}`}
      role="navigation"
      aria-label="Sections"
    >
      <Tooltip content="Streams">
        <button
          type="button"
          onClick={() => navigate(paths.streams)}
          className={`p-1.5 rounded transition-colors ${
            isStreams
              ? 'text-accent bg-accent-muted/70'
              : 'text-content-tertiary hover:text-content-primary hover:bg-surface-hover/60'
          }`}
          aria-label="Streams"
        >
          {STREAMS_ICON}
        </button>
      </Tooltip>
      <Tooltip content="KV Stores">
        <button
          type="button"
          onClick={() => navigate(paths.kvBuckets)}
          className={`p-1.5 rounded transition-colors ${
            isKV
              ? 'text-accent bg-accent-muted/70'
              : 'text-content-tertiary hover:text-content-primary hover:bg-surface-hover/60'
          }`}
          aria-label="KV Stores"
        >
          {KV_ICON}
        </button>
      </Tooltip>
      <Tooltip content="Object Store">
        <button
          type="button"
          onClick={() => navigate(paths.objectBuckets)}
          className={`p-1.5 rounded transition-colors ${
            isObjects
              ? 'text-accent bg-accent-muted/70'
              : 'text-content-tertiary hover:text-content-primary hover:bg-surface-hover/60'
          }`}
          aria-label="Object Store"
        >
          {OBJECTS_ICON}
        </button>
      </Tooltip>
      {entries.map((entry) => (
        <RailButton
          key={entry.to}
          entry={entry}
          active={isPage(entry)}
          listening={isListening(entry)}
          onClick={() => navigate(entry.to)}
        />
      ))}
    </nav>
  )

  const panel = (
    <nav
      className={`bg-surface-primary border-r flex flex-col overflow-hidden shrink-0 ${compact ? 'h-full w-full' : 'w-64'}`}
      role="navigation"
      aria-label="Streams navigation"
    >
      <div className="flex-1 overflow-auto scrollbar-thin">
        <CollapsibleSection
          title="Streams"
          icon={STREAMS_ICON}
          defaultOpen={true}
          storageKey="streams"
          isActive={isStreams}
          onOpen={invalidateStreams}
          actions={<CreateLink to={paths.newStream} label="Create stream" />}
        >
          <StreamList connectionId={connectionId} />
        </CollapsibleSection>

        <CollapsibleSection
          title="KV Stores"
          icon={KV_ICON}
          defaultOpen={false}
          storageKey="kv"
          isActive={isKV}
          onOpen={invalidateStreams}
          actions={<CreateLink to={paths.newKVBucket} label="Create KV bucket" />}
        >
          <KVList connectionId={connectionId} />
        </CollapsibleSection>

        <CollapsibleSection
          title="Object Store"
          icon={OBJECTS_ICON}
          defaultOpen={false}
          storageKey="objects"
          isActive={isObjects}
          onOpen={invalidateObjects}
          actions={<CreateLink to={paths.newObjectBucket} label="Create object bucket" />}
        >
          <ObjectList connectionId={connectionId} />
        </CollapsibleSection>

        {entries.map((entry) => (
          <PageLink key={entry.to} entry={entry} active={isPage(entry)} listening={isListening(entry)} />
        ))}
      </div>
    </nav>
  )

  if (!compact) {
    if (drawerOnly) return null
    return collapsed ? rail : panel
  }

  return (
    <>
      {!drawerOnly && rail}
      {showDrawer && (
        <div className="fixed inset-x-0 bottom-0 top-12 z-40" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-black/40 animate-fade-in" onClick={closeDrawer} data-testid="sidebar-backdrop" />
          <div
            ref={dialogRef}
            tabIndex={-1}
            onKeyDown={onKeyDown}
            className="relative h-full w-72 max-w-[85vw] shadow-xl focus:outline-none"
          >
            {panel}
          </div>
        </div>
      )}
    </>
  )
}
