import { useOutletContext } from 'react-router-dom'
import { BucketOverview } from '@/components/common/BucketOverview'
import { ObjectStoreIcon } from '@/components/ui'
import { useConnectionPaths } from '@/contexts/connection'
import { useObjectBuckets } from '@/contexts/objects'
import { formatBytes } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'

export default function ObjectsOverviewPage() {
  const paths = useConnectionPaths()
  const { connectionId } = useOutletContext<ConnectionOutletContext>()

  return (
    <BucketOverview
      title="Object Store"
      noun="object bucket"
      query={useObjectBuckets(connectionId)}
      createHref={paths.newObjectBucket}
      hrefFor={paths.objectBucket}
      icon={<ObjectStoreIcon className="w-full h-full" />}
      emptyDescription="Create a bucket to store files and binary objects on this server."
      contentsOf={(b) => (b.objects != null ? `${plural(b.objects, 'object')} · ` : '') + formatBytes(b.size)}
    />
  )
}
