import type { FeedGap } from '@/contexts/live'
import { formatCount, formatTimeWithMs } from '@/utils/formatters'
import { plural } from '@/utils/plural'

const COUNTED: Partial<Record<FeedGap['gap'], string>> = {
  rate: 'skipped: over the display rate',
  overflow: 'lost: they came faster than natscope could pass them on',
  removed: 'no longer in the stream: taken by a consumer, deleted or expired',
  backlog: 'passed over: too many came while this view was away',
}

const UNCOUNTED: Partial<Record<FeedGap['gap'], string>> = {
  nats: 'natscope had lost its NATS server',
  hidden: 'this tab was in the background',
  stopped: 'this view was not listening',
  changed: 'the subscription was changed',
  offline: 'this page had lost natscope',
}

const NOT_KEPT = 'Core NATS keeps no copy, so they cannot be read later.'
const IN_STREAM = 'They are in the stream: open History to read them.'

/** What a gap says in the list, and more on its tooltip. */
export function gapText({ gap, count, fromSequence, toSequence, since, until }: FeedGap): { text: string; hint?: string } {
  if (gap === 'recreated') return { text: 'This is another stream than before: it was created again, or the connection leads elsewhere. Its sequences start anew' }
  const why = COUNTED[gap]
  if (!why) {
    const when = since && until ? ` from ${formatTimeWithMs(since)} to ${formatTimeWithMs(until)}` : ''
    return { text: `Messages may be missing${when}: ${UNCOUNTED[gap]}`, hint: NOT_KEPT }
  }
  const range = fromSequence && toSequence ? (fromSequence === toSequence ? ` #${fromSequence}` : ` #${fromSequence} to #${toSequence}`) : ''
  const text = count > 0 ? `${plural(count, 'message', undefined, formatCount)}${range} ${why}` : `Some messages${range && ` of${range}`} may be ${why}`
  if (gap === 'removed') return { text }
  return { text, hint: fromSequence ? IN_STREAM : NOT_KEPT }
}
