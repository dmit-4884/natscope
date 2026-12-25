import { useMemo } from 'react'
import { useParams } from 'react-router-dom'
import { SidebarSectionList } from '@/components/common/sidebar/SidebarSectionList'
import { ObjectStoreIcon } from '@/components/ui'
import { useConnectionPaths } from '@/contexts/connection'
import { useObjectBuckets } from '@/contexts/objects'

const SEALED_ICON = (
  <svg className="w-3 h-3 text-orange-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
  </svg>
)

interface ObjectListProps {
  connectionId: string
}

export default function ObjectList({ connectionId }: ObjectListProps) {
  const paths = useConnectionPaths()
  const { bucketName: selectedBucket } = useParams()
  const query = useObjectBuckets(connectionId)
  const names = useMemo(() => query.data?.map((b) => b.bucket), [query.data])
  const sealed = useMemo(() => new Set(query.data?.filter((b) => b.sealed).map((b) => b.bucket)), [query.data])

  return (
    <SidebarSectionList
      connectionId={connectionId}
      section="objects"
      query={query}
      names={names}
      selectedName={selectedBucket}
      hrefFor={paths.objectBucket}
      createHref={paths.newObjectBucket}
      noun="object bucket"
      storeNoun="object store"
      icon={<ObjectStoreIcon className="w-full h-full" />}
      description="Create your first bucket to upload and share blobs."
      createTitle="Create Object Store"
      renderBadge={(name) => (sealed.has(name) ? SEALED_ICON : null)}
    />
  )
}
