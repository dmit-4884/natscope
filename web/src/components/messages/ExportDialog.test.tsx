import { beforeEach, describe, it, expect, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen, waitFor } from '@/test/utils'
import type { Message } from '@/types/nats'
import ExportDialog from './ExportDialog'

const createMessage = (overrides: Partial<Message> = {}): Message => ({
  sequence: 1,
  subject: 'test.subject',
  timestamp: Date.now(),
  data_base64: btoa('{"key": "value"}'),
  data_size: 16,
  content_type: 'json',
  ...overrides,
})

describe('ExportDialog', () => {
  it('renders when open', () => {
    const msg = createMessage()
    render(
      <ExportDialog
        isOpen={true}
        onClose={vi.fn()}
        messages={[msg]}
        streamName="test-stream"
      />
    )
    expect(screen.getByText('Export Messages')).toBeDefined()
  })

  it('does not render when closed', () => {
    render(
      <ExportDialog
        isOpen={false}
        onClose={vi.fn()}
        messages={[]}
        streamName="test-stream"
      />
    )
    expect(screen.queryByText('Export Messages')).toBeNull()
  })

  it('shows format options', () => {
    render(
      <ExportDialog
        isOpen={true}
        onClose={vi.fn()}
        messages={[createMessage()]}
        streamName="test-stream"
      />
    )
    expect(screen.getByText('JSON')).toBeDefined()
    expect(screen.getByText('NDJSON')).toBeDefined()
    expect(screen.getByText('CSV')).toBeDefined()
  })

  it('shows include decoded checkbox', () => {
    const msg = createMessage({ decoded: { key: 'decoded_value' }, decoded_type: 'my.Type' })
    render(
      <ExportDialog
        isOpen={true}
        onClose={vi.fn()}
        messages={[msg]}
        streamName="test-stream"
      />
    )
    expect(screen.getByText(/decoded protobuf/i)).toBeDefined()
  })

  it('shows export count', () => {
    render(
      <ExportDialog
        isOpen={true}
        onClose={vi.fn()}
        messages={[createMessage(), createMessage({ sequence: 2 })]}
        streamName="test-stream"
      />
    )
    expect(screen.getByText('2')).toBeDefined()
  })

  it('calls onClose when Cancel is clicked', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <ExportDialog
        isOpen={true}
        onClose={onClose}
        messages={[createMessage()]}
        streamName="test-stream"
      />
    )
    await user.click(screen.getByText('Cancel'))
    expect(onClose).toHaveBeenCalled()
  })
})

describe('ExportDialog range export', () => {
  const download = vi.hoisted(() => ({ blobs: [] as Blob[], names: [] as string[] }))
  const api = vi.hoisted(() => ({ getMessages: vi.fn(), getMessage: vi.fn() }))
  const toasts = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), warning: vi.fn(), error: vi.fn() }))

  vi.mock('@/api/messages', () => api)
  vi.mock('@/utils/toast', () => ({ toast: toasts }))
  vi.mock('@/contexts/settings', () => ({
    useMessagesPolicy: () => ({ defaultExportFormat: 'ndjson', exportRangeLimit: 50_000 }),
  }))

  const page = (from: number, count: number, hasMore: boolean) => ({
    messages: Array.from({ length: count }, (_, i) => createMessage({ sequence: from + i })),
    has_more: hasMore,
    next_seq: hasMore ? from + count : 0,
    stream_first_seq: 1,
    stream_deleted: 0,
  })

  beforeEach(() => {
    download.blobs.length = 0
    api.getMessages.mockReset()
    api.getMessage.mockReset()
    Object.values(toasts).forEach((fn) => fn.mockReset())
    URL.createObjectURL = vi.fn((blob: Blob) => {
      download.blobs.push(blob)
      return 'blob:x'
    })
    URL.revokeObjectURL = vi.fn()
  })

  const renderRange = (props: Partial<React.ComponentProps<typeof ExportDialog>> = {}) =>
    render(<ExportDialog isOpen onClose={vi.fn()} messages={[]} streamName="ORDERS" connectionId="c1" streamFirstSeq={1} totalCount={5000} {...props} />)

  it('walks only the subject the toolbar filters on, and says so', async () => {
    api.getMessages.mockResolvedValue(page(1, 3, false))
    const user = userEvent.setup()
    renderRange({ subjectFilter: 'orders.eu.>' })

    await user.click(screen.getByTestId('export-scope-range'))
    expect(screen.getByText(/orders\.eu\.>/)).toBeDefined()
    await user.click(screen.getByTestId('export-confirm'))

    await waitFor(() => expect(api.getMessages).toHaveBeenCalled())
    expect(api.getMessages.mock.calls[0][1]).toMatchObject({ subject_filter: 'orders.eu.>', max_payload_bytes: 0 })
  })

  it('exports exactly the typed limit however the options were touched before', async () => {
    api.getMessages.mockImplementation(async (_s: string, params: { start_seq: number }) => page(params.start_seq, 500, true))
    const user = userEvent.setup()
    renderRange()

    await user.click(screen.getByTestId('export-scope-range'))
    fireEvent.change(screen.getByTestId('export-limit'), { target: { value: '620' } })
    await user.click(screen.getByText('CSV'))
    await user.click(screen.getByText('NDJSON'))
    await user.click(screen.getByTestId('export-confirm'))

    await waitFor(() => expect(download.blobs).toHaveLength(1))
    const text = await download.blobs[0].text()
    expect(text.trim().split('\n')).toHaveLength(620)
    expect(toasts.warning).toHaveBeenCalledWith(expect.stringContaining('620'))
  })

  it('saves what was fetched when Cancel lands inside a page fetch', async () => {
    let calls = 0
    api.getMessages.mockImplementation((_s: string, params: { start_seq: number }, signal?: AbortSignal) => {
      calls++
      if (calls === 1) return Promise.resolve(page(params.start_seq, 500, true))
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    })
    const user = userEvent.setup()
    renderRange()

    await user.click(screen.getByTestId('export-scope-range'))
    await user.click(screen.getByTestId('export-confirm'))
    await waitFor(() => expect(calls).toBe(2))
    await user.click(screen.getByTestId('export-cancel'))

    await waitFor(() => expect(download.blobs).toHaveLength(1))
    expect((await download.blobs[0].text()).trim().split('\n')).toHaveLength(500)
    expect(toasts.warning).toHaveBeenCalledWith(expect.stringMatching(/Export cancelled, 500 of 50,000 messages saved/))
  })

  it('refuses a limit above one million and says the file is built in the browser', () => {
    renderRange()
    fireEvent.click(screen.getByTestId('export-scope-range'))

    fireEvent.change(screen.getByTestId('export-limit'), { target: { value: '5000000' } })

    expect(screen.getByText('Enter 1,000,000 or less')).toBeInTheDocument()
    expect(screen.getByTestId('export-confirm')).toBeDisabled()
    expect(screen.getByText(/built in the browser/i)).toBeDefined()
  })

  it.each([
    ['Cancel', () => fireEvent.click(screen.getByTestId('export-cancel'))],
    ['closing the page', (unmount: () => void) => unmount()],
  ])('loads and saves nothing more after %s in an export of the list', async (_name, stop) => {
    let finish: (message: Message) => void = () => undefined
    api.getMessage.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const { unmount } = renderRange({ messages: [createMessage({ truncated: true })] })
    fireEvent.click(screen.getByTestId('export-confirm'))
    await waitFor(() => expect(api.getMessage).toHaveBeenCalled())

    stop(unmount)

    expect(api.getMessage.mock.calls[0][3].aborted).toBe(true)
    finish(createMessage())
    await new Promise((resolve) => setTimeout(resolve))
    expect(download.blobs).toHaveLength(0)
  })

  it('names what the stream lost while it was read, and saves the rest', async () => {
    api.getMessages
      .mockResolvedValueOnce(page(1, 500, true))
      .mockResolvedValueOnce({ ...page(4501, 500, false), stream_first_seq: 4501 })
    renderRange()
    fireEvent.click(screen.getByTestId('export-scope-range'))
    fireEvent.click(screen.getByTestId('export-confirm'))

    await waitFor(() => expect(download.blobs).toHaveLength(1))
    expect(toasts.success).not.toHaveBeenCalled()
    expect(toasts.warning).toHaveBeenCalledWith(expect.stringContaining('#501 to #4500'))
  })

  it('saves what it has when the stream goes away', async () => {
    api.getMessages.mockResolvedValueOnce(page(1, 500, true)).mockRejectedValueOnce(new Error('stream not found'))
    renderRange()
    fireEvent.click(screen.getByTestId('export-scope-range'))
    fireEvent.click(screen.getByTestId('export-confirm'))

    await waitFor(() => expect(download.blobs).toHaveLength(1))
    expect((await download.blobs[0].text()).trim().split('\n')).toHaveLength(500)
    expect(toasts.error).toHaveBeenCalledWith('Export stopped, 500 messages saved: stream not found')
  })

  it('counts the messages that did not decode in full', async () => {
    const partial = createMessage({
      decoded: { id: 1 },
      decode_notes: { status: 'partial', validBytes: 3, issues: [], issueCount: 0 },
      decode_error: 'unexpected EOF',
    })
    render(<ExportDialog isOpen onClose={vi.fn()} messages={[partial, createMessage()]} streamName="ORDERS" />)
    fireEvent.click(screen.getByTestId('export-confirm'))
    await waitFor(() => expect(toasts.warning).toHaveBeenCalledWith(expect.stringMatching(/^1 message did not decode in full/)))
  })

  it('saves what was fetched of a range when the page closes, and says so', async () => {
    let calls = 0
    api.getMessages.mockImplementation((_s: string, params: { start_seq: number }, signal?: AbortSignal) => {
      calls++
      if (calls === 1) return Promise.resolve(page(params.start_seq, 500, true))
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    })
    const { unmount } = renderRange()
    fireEvent.click(screen.getByTestId('export-scope-range'))
    fireEvent.click(screen.getByTestId('export-confirm'))
    await waitFor(() => expect(calls).toBe(2))

    unmount()
    await waitFor(() => expect(download.blobs).toHaveLength(1))
    expect(toasts.warning).toHaveBeenCalledWith(expect.stringMatching(/Export cancelled, 500 of 50,000 messages saved/))
  })
})
