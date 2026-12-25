import { useOutletContext } from 'react-router-dom'
import { BucketOverview } from '@/components/common/BucketOverview'
import { KVStoreIcon } from '@/components/ui'
import { useConnectionPaths } from '@/contexts/connection'
import { useKVBuckets } from '@/contexts/kv'
import { formatBytes } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'

export default function KVOverviewPage() {
  const paths = useConnectionPaths()
  const { connectionId } = useOutletContext<ConnectionOutletContext>()

  return (
    <BucketOverview
      title="KV Stores"
      noun="KV bucket"
      query={useKVBuckets(connectionId)}
      createHref={paths.newKVBucket}
      hrefFor={paths.kvBucket}
      icon={<KVStoreIcon className="w-full h-full" />}
      emptyDescription="Create a bucket to store key-value data on this server."
      contentsOf={(b) => `${plural(b.values, 'revision')} · ${formatBytes(b.bytes)} · history ${b.history}`}
    />
  )
}
