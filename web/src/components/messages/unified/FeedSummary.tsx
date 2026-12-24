import Tooltip from '@/components/common/Tooltip'
import { isGap, type FeedState } from '@/contexts/live'
import { formatCount } from '@/utils/formatters'
import { plural } from '@/utils/plural'

/** The counts of a live view: every message that came is shown, hidden by the filter, or skipped. */
export function FeedSummary({ feed }: { feed: Pick<FeedState, 'counts' | 'rows' | 'limit' | 'paused'> }) {
  const { received, filtered, skipped } = feed.counts
  const shown = received - filtered - skipped
  const listed = feed.rows.reduce((n, row) => (isGap(row) ? n : n + 1), 0)
  return (
    <span className="tabular-nums" data-testid="feed-counts">
      {plural(received, 'message', undefined, formatCount)} received
      {filtered > 0 && ` · ${formatCount(filtered)} hidden by the filter`}
      {skipped > 0 && (
        <>
          {' · '}
          <Tooltip content="A line in the list marks every place where messages were skipped, and says why.">
            <span className="text-status-warning-text" data-testid="feed-skipped">{`${formatCount(skipped)} skipped`}</span>
          </Tooltip>
        </>
      )}
      {shown !== received && ` · ${formatCount(shown)} shown`}
      {!feed.paused && shown > listed && ` · the list keeps the last ${formatCount(feed.limit)}`}
    </span>
  )
}
