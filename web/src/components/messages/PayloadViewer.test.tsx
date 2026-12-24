import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useLayoutEffect, type ComponentProps } from 'react'
import { act, fireEvent, render, screen } from '@/test/utils'
import PayloadViewer from './PayloadViewer'

describe('PayloadViewer', () => {
  it('shows a JSON payload in its first frame after a decoded one', () => {
    const frames: string[] = []
    function Frame(props: ComponentProps<typeof PayloadViewer>) {
      useLayoutEffect(() => {
        frames.push(document.body.textContent ?? '')
      })
      return <PayloadViewer {...props} />
    }

    const view = render(<Frame rawData={btoa('\u0008\u0001')} decodedData={{ name: 'picked' }} defaultMode="decoded" />)
    frames.length = 0
    view.rerender(<Frame rawData={btoa('{"order":"o-1"}')} jsonData={{ order: 'o-1' }} defaultMode="json" />)

    expect(frames[0]).toContain('JSON Data')
    expect(frames[0]).toContain('o-1')
  })

  it('opens the next message in its own view, not the one picked for the previous message', () => {
    const frames: string[] = []
    function Frame(props: ComponentProps<typeof PayloadViewer>) {
      useLayoutEffect(() => {
        frames.push(document.body.textContent ?? '')
      })
      return <PayloadViewer {...props} />
    }

    const view = render(<Frame rawData={btoa('{"order":"o-1"}')} jsonData={{ order: 'o-1' }} defaultMode="json" />)
    fireEvent.click(screen.getByRole('tab', { name: /Hex/ }))
    expect(document.body.textContent).toContain('Hex Dump')
    frames.length = 0
    view.rerender(<Frame rawData={btoa('{"order":"o-2"}')} jsonData={{ order: 'o-2' }} defaultMode="json" />)

    expect(frames[0]).not.toContain('Hex Dump')
    expect(frames[0]).toContain('JSON Data')
  })
})

describe('PayloadViewer without the default tab', () => {
  it('shows the beginning of JSON that is cut in the middle as JSON', () => {
    render(<PayloadViewer rawData={btoa('{"order":"o-1","text":"cut')} isJson truncated />)

    expect(screen.getByRole('tab', { name: 'JSON' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveTextContent('"text":"cut')
  })
})

describe('PayloadViewer of text', () => {
  it('shows the text first and takes letters for no Protobuf', () => {
    render(<PayloadViewer rawData={btoa('<a>x</a>')} />)
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Text, UTF-8 (8 B)', 'Base64'])
    expect(screen.queryByRole('tab', { name: 'Wire' })).toBeNull()
  })

  it('says that an empty payload is empty', () => {
    render(<PayloadViewer rawData="" />)
    expect(screen.getByText('The payload is empty.')).toBeInTheDocument()
  })
})

describe('PayloadViewer copies', () => {
  const copied = () => vi.mocked(navigator.clipboard.writeText).mock.lastCall?.[0]
  const copy = (at = 0) => act(async () => void fireEvent.click(screen.getAllByRole('button', { name: /^Copy/ })[at]))
  beforeEach(() => void vi.mocked(navigator.clipboard.writeText).mockClear())

  it('the whole payload where the page has its beginning', async () => {
    const whole = btoa('hello world, all of it')
    render(<PayloadViewer rawData={whole.slice(0, 8)} truncated readWhole={() => Promise.resolve(whole)} />)
    await copy()
    expect(copied()).toBe('hello world, all of it')
    await copy(1)
    expect(copied()).toBe(whole)
  })

  it('the beginning, and says so, when there is no more', async () => {
    render(<PayloadViewer rawData={btoa('hello ')} truncated truncatedFullSize={100} />)
    expect(screen.getAllByRole('button', { name: 'Copy the first 6 B' })).toHaveLength(2)
  })

  it('no text of bytes that are none', async () => {
    render(<PayloadViewer rawData={btoa('\xff\xfe\x80')} />)
    expect(screen.getByText(/this text cannot be copied/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Copy' })).toHaveLength(1)
    await copy()
    expect(copied()).toBe(btoa('\xff\xfe\x80'))
  })

  it('a hex dump that xxd reads back', async () => {
    render(<PayloadViewer rawData={btoa('abcdefghijklmnopqr')} defaultMode="hex" />)
    await copy()
    expect(copied()).toBe(
      '00000000: 61 62 63 64 65 66 67 68 69 6a 6b 6c 6d 6e 6f 70  abcdefghijklmnop\n00000010: 71 72                                            qr',
    )
  })
})

describe('PayloadViewer while decoding', () => {
  it('holds the decoding notice back so a quick decode does not flash it', () => {
    render(<PayloadViewer rawData={btoa('\u0008\u0001')} isDecoding defaultMode="decoded" />)

    expect(screen.getByText('Decoding...').closest('.reveal-after-delay')).not.toBeNull()
  })
})
