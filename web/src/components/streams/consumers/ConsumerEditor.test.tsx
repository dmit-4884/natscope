import { useState } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@/test/utils'
import type { ConsumerCreateRequest } from '@/types/management'
import { ConsumerEditor } from './ConsumerEditor'
import { consumerIssuesOf, NEW_CONSUMER, type ConsumerConfigIssue } from './consumerRules'

const server = vi.hoisted(() => ({ unsupported: undefined as string | undefined }))

vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  useActiveConnection: () => ({ connectionId: 'c1' }),
  useServerCapabilities: () => ({ unsupportedReason: () => server.unsupported }),
}))

interface HarnessProps {
  initial?: ConsumerCreateRequest
  stored?: ConsumerCreateRequest | null
  refusals?: ConsumerConfigIssue[]
  warnings?: string[]
}

function Harness({ initial = { name: 'worker' }, stored = null, refusals = [], warnings = [] }: HarnessProps) {
  const [value, setValue] = useState(initial)
  const [mode, setMode] = useState<'form' | 'json'>('form')
  return (
    <>
      <ConsumerEditor
        title="Create New Consumer"
        subtitle="Create a consumer"
        mode={mode}
        onModeChange={setMode}
        value={value}
        onChange={setValue}
        stored={stored}
        issues={consumerIssuesOf(value, { stored })}
        refusals={refusals}
        warnings={warnings}
        brokenText={null}
        onBrokenText={vi.fn()}
        isSaving={false}
        onCancel={vi.fn()}
        onCreate={vi.fn().mockResolvedValue(undefined)}
      />
      <output data-testid="value">{JSON.stringify(value)}</output>
    </>
  )
}

const currentValue = () => JSON.parse(screen.getByTestId('value').textContent ?? '{}') as ConsumerCreateRequest
const openSection = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const createButton = () => screen.getByRole('button', { name: 'Create Consumer' })

function typeJson(text: string) {
  fireEvent.click(screen.getByRole('tab', { name: 'JSON View' }))
  fireEvent.input(screen.getByLabelText('Configuration as JSON'), { target: { value: text } })
}

beforeEach(() => {
  server.unsupported = undefined
})

describe('ConsumerEditor for a new consumer', () => {
  it('wants a name, or an ephemeral consumer', () => {
    render(<Harness initial={NEW_CONSUMER} />)
    expect(screen.getByTestId('consumer-blocked-reason')).toHaveTextContent('Name: Enter a name')
    expect(createButton()).toBeDisabled()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Ephemeral' }))
    expect(createButton()).toBeEnabled()
  })

  it('shows the settings of push delivery once there is a deliver subject, and hides those of pull', () => {
    render(<Harness />)
    openSection('Push Delivery')
    expect(screen.queryByLabelText('Deliver Group')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pull Limits' })).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Deliver Subject'), { target: { value: 'to.me' } })

    expect(screen.getByLabelText('Deliver Group')).toBeInTheDocument()
    expect(screen.getByLabelText('Rate Limit (bps)')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pull Limits' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Priority Groups' })).not.toBeInTheDocument()
  })

  it('asks for a start sequence with the policy that needs one', () => {
    render(<Harness />)
    expect(screen.queryByLabelText('Start Sequence')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Deliver Policy'), { target: { value: 'by_start_sequence' } })
    expect(screen.getByLabelText('Start Sequence')).toHaveValue('1')
  })

  it('closes Ack Wait while there is a Backoff, and says why', () => {
    render(<Harness initial={{ name: 'worker', backoff: [1_000_000_000] }} />)
    expect(screen.getByLabelText('Ack Wait')).toHaveAttribute('readonly')
    expect(screen.getByText(/NATS uses the first interval/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Remove Backoff 1' }))
    expect(screen.getByLabelText('Ack Wait')).not.toHaveAttribute('readonly')
  })

  it('takes several filters, one per field', () => {
    render(<Harness />)
    fireEvent.change(screen.getByLabelText('Subject 1'), { target: { value: 'orders.a' } })
    fireEvent.click(screen.getByRole('button', { name: '+ Add Subject' }))
    fireEvent.change(screen.getByLabelText('Subject 2'), { target: { value: 'orders.*' } })
    expect(currentValue().filter_subjects).toEqual(['orders.a', 'orders.*'])
    expect(screen.getByRole('alert')).toHaveTextContent('"orders.a" and "orders.*" overlap.')
  })

  it('asks for groups and the pinned TTL as the priority policy needs them', () => {
    render(<Harness />)
    openSection('Priority Groups')
    fireEvent.change(screen.getByLabelText('Priority Policy'), { target: { value: 'overflow' } })
    expect(screen.queryByLabelText('Pinned TTL')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Priority Policy'), { target: { value: 'pinned_client' } })
    fireEvent.change(screen.getByLabelText('Pinned TTL'), { target: { value: '90s' } })
    expect(currentValue()).toMatchObject({ priority_policy: 'pinned_client', priority_timeout: 90_000_000_000 })
    expect(screen.getByTestId('consumer-blocked-reason')).toHaveTextContent('Groups: Add at least one group.')
  })

  it('locks the priority policy on a server that has none', () => {
    server.unsupported = 'Requires NATS 2.11+ (connected server is v2.10.24)'
    render(<Harness />)
    openSection('Priority Groups')
    expect(screen.getByText(server.unsupported)).toBeInTheDocument()
    expect(screen.getByLabelText('Priority Policy')).toHaveAttribute('readonly')
  })

  it('opens the section of a setting NATS refused and shows its words there', () => {
    render(<Harness refusals={[{ field: 'num_replicas', message: 'NATS refused it: replicas > 1 not supported' }]} />)
    expect(screen.getByLabelText('Replicas')).toBeInvalid()
    expect(screen.getByText(/replicas > 1 not supported/)).toBeInTheDocument()
  })

  it('warns without standing in the way', () => {
    render(<Harness warnings={['Nothing will come from this filter.']} />)
    expect(screen.getByTestId('consumer-warning')).toHaveTextContent('Nothing will come from this filter.')
    expect(createButton()).toBeEnabled()
  })
})

describe('ConsumerEditor for an existing consumer', () => {
  it('locks exactly what NATS does not let change', () => {
    const stored: ConsumerCreateRequest = { name: 'worker', deliver_subject: 'to.me' }
    render(<Harness initial={stored} stored={stored} />)
    for (const section of ['Delivery', 'Acknowledgement', 'Push Delivery', 'Lifetime & Storage']) {
      if (screen.getByRole('button', { name: section }).getAttribute('aria-expanded') !== 'true') openSection(section)
    }
    for (const label of ['Name', 'Deliver Policy', 'Replay Policy', 'Ack Policy', 'Idle Heartbeat']) {
      expect(screen.getByLabelText(label), label).toHaveAttribute('readonly')
    }
    for (const label of ['Description', 'Deliver Subject', 'Deliver Group', 'Replicas', 'Inactive Threshold', 'Max Ack Pending']) {
      expect(screen.getByLabelText(label), label).not.toHaveAttribute('readonly')
    }
    expect(screen.getByRole('checkbox', { name: 'Headers Only' })).toBeEnabled()
    expect(screen.getByRole('checkbox', { name: 'Memory Storage' })).toBeDisabled()
  })
})

describe('ConsumerEditor JSON view', () => {
  it.each([
    ['broken JSON', '{"name": "other" oops', /JSON Error/],
    ['a misspelt field', '{"name": "a", "max_delivr": 3}', /Unknown field "max_delivr"/],
    ['a value outside the list', '{"name": "a", "ack_policy": "sometimes"}', /"ack_policy" must be one of: explicit, all, none/],
    ['a negative limit', '{"name": "a", "max_ack_pending": -5}', /"max_ack_pending" must be from 1 to/],
  ])('refuses %s instead of sending the last correct text', (_name, text, message) => {
    render(<Harness />)
    typeJson('{"name": "first"}')
    typeJson(text)

    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(createButton()).toBeDisabled()
  })

  it('takes the answer of nats consumer info', () => {
    render(<Harness />)
    typeJson(
      JSON.stringify({
        stream_name: 'ORDERS',
        config: {
          name: 'copy', durable_name: 'copy', filter_subject: 'orders.>', deliver_policy: 'all', ack_policy: 'explicit', ack_wait: 1_000_000_000,
          backoff: [1_000_000_000, 5_000_000_000], replay_policy: 'instant', max_waiting: 512, max_ack_pending: 1000, max_deliver: -1, num_replicas: 0,
          pause_until: '2026-12-24T12:00:00Z', metadata: { '_nats.level': '1', team: 'core' },
        },
      }),
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(createButton()).toBeEnabled()
    expect(currentValue()).toMatchObject({ name: 'copy', ephemeral: false, filter_subjects: ['orders.>'], metadata: { team: 'core' } })
    expect(currentValue()).not.toHaveProperty('ack_wait')
  })

  it('keeps a consumer of nats consumer info ephemeral, and says that a pause does not come along', () => {
    render(<Harness />)
    const info = (config: object) => JSON.stringify({ stream_name: 'ORDERS', name: 'eph', config: { name: 'eph', ack_policy: 'explicit', ...config } })
    typeJson(info({ inactive_threshold: 5_000_000_000 }))
    expect(currentValue()).toMatchObject({ name: 'eph', ephemeral: true })
    typeJson('{"name": "bare", "ack_policy": "explicit", "metadata": {"_nats.ver": "2.15.3"}}')
    expect(currentValue()).toMatchObject({ name: 'bare', ephemeral: true })
    typeJson('{"name": "typed", "ack_policy": "explicit"}')
    expect(currentValue()).not.toHaveProperty('ephemeral', true)

    typeJson(info({ durable_name: 'eph', pause_until: '2999-01-01T00:00:00Z' }))
    expect(screen.getByRole('alert')).toHaveTextContent('"pause_until" is not a setting of this form: remove it, and use Pause on the consumer')
    expect(createButton()).toBeDisabled()
  })

  it('shares its values with the form', () => {
    render(<Harness />)
    typeJson('{"name": "worker", "ephemeral": true, "backoff": ["1s", "5s"]}')
    fireEvent.click(screen.getByRole('tab', { name: 'Form View' }))
    expect(screen.getByRole('checkbox', { name: 'Ephemeral' })).toBeChecked()
    expect(screen.getByLabelText('Backoff 2')).toHaveValue('5s')
  })
})
