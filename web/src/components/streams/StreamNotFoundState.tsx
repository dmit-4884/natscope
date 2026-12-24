import { useNavigate } from 'react-router-dom'
import { useConnectionPaths } from '@/contexts/connection'
import { Button, EmptyState, WarningIcon } from '@/components/ui'

interface StreamNotFoundStateProps {
  streamName: string
  deleted?: boolean
  /** The publish form of the stream holds a message the user may want back. */
  unsentMessage?: boolean
}

export default function StreamNotFoundState({ streamName, deleted = false, unsentMessage = false }: StreamNotFoundStateProps) {
  const paths = useConnectionPaths()
  const navigate = useNavigate()

  return (
    <EmptyState
      size="lg"
      icon={<WarningIcon className="w-full h-full" />}
      title={deleted ? 'This stream was deleted' : `Stream "${streamName}" not found`}
      description={
        deleted
          ? `Stream "${streamName}" no longer exists on this connection.`
          : 'It may have been deleted, or it lives on a different connection.'
      }
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={() => navigate(paths.streams)}>Back to streams</Button>
          {unsentMessage && (
            <Button variant="secondary" onClick={() => navigate(paths.stream(streamName, 'publish'))}>
              Open your unsent message
            </Button>
          )}
        </div>
      }
    />
  )
}
