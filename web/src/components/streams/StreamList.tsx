import { useMemo } from 'react'
import { useParams } from 'react-router-dom'
import { SidebarSectionList } from '@/components/common/sidebar/SidebarSectionList'
import { StreamsIcon } from '@/components/ui'
import { useConnectionPaths } from '@/contexts/connection'
import { isRegularStreamName, useStreamNames } from '@/contexts/streams'
import { streamNameOf } from '@/utils/paths'

interface StreamListProps {
  connectionId: string
}

export default function StreamList({ connectionId }: StreamListProps) {
  const paths = useConnectionPaths()
  const selectedStream = streamNameOf(useParams())
  const query = useStreamNames(connectionId)
  // The streams of KV and Object Store buckets are in sections of their own.
  const streams = useMemo(() => query.data?.filter(isRegularStreamName), [query.data])

  return (
    <SidebarSectionList
      connectionId={connectionId}
      section="streams"
      query={query}
      names={streams}
      selectedName={selectedStream}
      hrefFor={(name) => paths.stream(name)}
      createHref={paths.newStream}
      noun="stream"
      storeNoun="stream"
      icon={<StreamsIcon className="w-full h-full" />}
      description="Create your first stream to start publishing messages."
    />
  )
}
