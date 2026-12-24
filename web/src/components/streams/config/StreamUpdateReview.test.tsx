import { describe, it, expect, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { render, screen } from '@/test/utils'
import type { ConsumerInfo, StreamConfig, StreamConfigPatch } from '@/types/nats'
import { StreamUpdateReview } from './StreamUpdateReview'

vi.mock('@/contexts/streams', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/streams')>()),
  useConsumers: (_connection: string, stream?: string) => ({
    data: stream
      ? (['payments.created', 'pay.>', undefined, 'other'].map((filter, i) => ({
          name: `c${i}`,
          num_pending: 0,
          num_ack_pending: 0,
          config: { filter_subject: filter },
        })) as ConsumerInfo[])
      : undefined,
  }),
  useOverLimits: () => ({ isPending: false, isError: false, data: undefined }),
}))

const current: StreamConfig = { name: 'PAYMENTS', subjects: ['payments.>'] }

function review(patch: StreamConfigPatch) {
  render(
    <MemoryRouter>
      <StreamUpdateReview
        connectionId="c1"
        streamName="PAYMENTS"
        current={current}
        next={{ ...current, ...patch } as StreamConfig}
        patch={patch}
        isLoading={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />
    </MemoryRouter>,
  )
}

describe('StreamUpdateReview', () => {
  it('names the consumers the new subjects leave without messages', () => {
    review({ subjects: ['pay.>'] })
    expect(screen.getByTestId('consumers-cut-off')).toHaveTextContent(
      'The filter of c0 matches none of the new subjects, so no new message reaches this consumer.',
    )
  })

  it('says nothing about consumers when the subjects stay', () => {
    review({ description: 'new' })
    expect(screen.queryByTestId('consumers-cut-off')).not.toBeInTheDocument()
  })
})
