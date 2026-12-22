import { Button, EmptyState } from '@/components/ui'
import { useCompactLayout } from '@/hooks/useMediaQuery'
import { useSidebarUiStore } from '@/stores/sidebarUiStore'

const STREAMS_ICON = (
  <svg className="w-full h-full" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
  </svg>
)

export default function StreamsIndexPage() {
  const compact = useCompactLayout()
  const setDrawerOpen = useSidebarUiStore((s) => s.setDrawerOpen)
  return (
    <div className="flex-1 flex items-center justify-center">
      <h1 className="sr-only">Streams</h1>
      <EmptyState
        icon={STREAMS_ICON}
        title={compact ? 'No stream open' : 'Select a stream from the sidebar'}
        action={
          compact ? (
            <Button size="sm" onClick={() => setDrawerOpen(true)}>
              Show streams
            </Button>
          ) : undefined
        }
      />
    </div>
  )
}
