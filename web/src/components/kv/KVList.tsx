import { useMemo } from 'react'
import { useParams } from 'react-router-dom'
import { SidebarSectionList } from '@/components/common/sidebar/SidebarSectionList'
import { KVStoreIcon } from '@/components/ui'
import { useConnectionPaths } from '@/contexts/connection'
import { useStreamNames } from '@/contexts/streams'

const KV_STREAM_PREFIX = 'KV_'

interface KVListProps {
  connectionId: string
}

export default function KVList({ connectionId }: KVListProps) {
  const paths = useConnectionPaths()
  const { bucketName: selectedBucket } = useParams()
  const query = useStreamNames(connectionId)
  const buckets = useMemo(
    () => query.data?.filter((name) => name.startsWith(KV_STREAM_PREFIX)).map((name) => name.slice(KV_STREAM_PREFIX.length)),
    [query.data],
  )

  return (
    <SidebarSectionList
      connectionId={connectionId}
      section="kv"
      query={query}
      names={buckets}
      selectedName={selectedBucket}
      hrefFor={paths.kvBucket}
      createHref={paths.newKVBucket}
      noun="KV bucket"
      storeNoun="KV store"
      icon={<KVStoreIcon className="w-full h-full" />}
      description="Create your first key-value bucket to start storing data."
      createTitle="Create KV Store"
    />
  )
}
