import { useState } from 'react'
import { getErrorMessage } from '@/api/errors'
import ConfigDiffModal from '@/components/common/ConfigDiffModal'
import { Alert } from '@/components/ui'
import { TypedNameInput } from '@/components/ui/TypedNameInput'
import { mayRemoveMessages, useConsumers, useOverLimits } from '@/contexts/streams'
import type { StreamConfig, StreamConfigPatch } from '@/types/nats'
import { formatCount } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import { getFilterSubjectsArray, isOutOfReach } from '../consumers/consumerUtils'

interface Props {
  connectionId: string
  streamName: string
  current: StreamConfig
  next: StreamConfig
  patch: StreamConfigPatch
  isLoading: boolean
  onClose: () => void
  onConfirm: () => unknown
}

/** The last look at an edit: what changes, and how many stored messages the new limits remove. */
export function StreamUpdateReview({ connectionId, streamName, current, next, patch, isLoading, onClose, onConfirm }: Props) {
  const [typed, setTyped] = useState('')
  const loss = useOverLimits(connectionId, streamName, patch)
  const mayRemove = mayRemoveMessages(patch)
  const isCounting = mayRemove && loss.isPending
  const lost = loss.data?.messages ?? 0
  const partOfInterest = patch.retention === 'interest' && lost === 0
  const asksForName = mayRemove && (loss.isError || lost > 0 || partOfInterest)
  const { data: consumers = [] } = useConsumers(connectionId, patch.subjects ? streamName : undefined)
  const cutOff = consumers.filter((consumer) => {
    const filters = getFilterSubjectsArray(consumer)
    const reachedBy = (config: StreamConfig) => !isOutOfReach(filters, { subjects: config.subjects ?? [], config })
    return reachedBy(current) && !reachedBy(next)
  })

  return (
    <ConfigDiffModal
      isOpen
      onClose={onClose}
      onConfirm={onConfirm}
      title="Confirm Stream Configuration Changes"
      description={`Review the changes to the stream "${streamName}" before applying them.`}
      originalConfig={current}
      newConfig={next}
      isLoading={isLoading}
      confirmDisabled={isCounting || (asksForName && typed !== streamName)}
      notice={
        <div className="space-y-3 empty:hidden">
          {cutOff.length > 0 && (
            <Alert variant="warning" title="Consumers without messages" data-testid="consumers-cut-off">
              The filter of {cutOff.map((consumer) => consumer.name).join(', ')} matches none of the new subjects, so no new message reaches{' '}
              {cutOff.length === 1 ? 'this consumer' : 'these consumers'}.
            </Alert>
          )}
          {isCounting && <p role="status" className="text-sm text-content-tertiary">Counting the messages the new limits remove...</p>}
          {!isCounting && asksForName && (
            <>
              <Alert variant="warning" title="Messages will be deleted" data-testid="limit-loss">
                {loss.isError
                  ? `Could not count the messages (${getErrorMessage(loss.error)}). Those over the new limits are deleted at once and cannot be restored.`
                  : partOfInterest
                    ? 'With Interest retention the server deletes every message that no consumer still waits for. This cannot be undone.'
                    : `Saving deletes ${loss.data?.approximate ? 'about ' : ''}${plural(lost, 'stored message', undefined, formatCount)} from ${streamName} at once. This cannot be undone.`}
              </Alert>
              <TypedNameInput name={streamName} value={typed} onChange={setTyped} />
            </>
          )}
        </div>
      }
    />
  )
}
