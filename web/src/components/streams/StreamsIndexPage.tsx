import { Button, EmptyState, StreamsIcon } from '@/components/ui'
import { useCompactLayout } from '@/hooks/useMediaQuery'
import { useSidebarUiStore } from '@/stores/sidebarUiStore'

export default function StreamsIndexPage() {
  const compact = useCompactLayout()
  const setDrawerOpen = useSidebarUiStore((s) => s.setDrawerOpen)
  return (
    <div className="flex-1 flex items-center justify-center">
      <h1 className="sr-only">Streams</h1>
      <EmptyState
        icon={<StreamsIcon className="w-full h-full" />}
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
