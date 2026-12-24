import { useImperativeHandle, type ReactNode, type Ref } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { scrollWithin } from '@/components/ui'
import { useTextScale } from '@/hooks/useTextScale'

/** Up to this many rows are all in the document, so the find of the browser sees them. */
const WINDOW_FROM = 500

export interface WindowedRowsHandle {
  scrollToRow: (index: number) => void
}

interface WindowedRowsProps {
  count: number
  /** The element that scrolls and holds the rows. Keep it in state: an effect in here runs before a ref out there is set. */
  scroller: HTMLElement | null
  /** Height of a row in pixels at the usual font size; an estimate when `measured`. */
  rowHeight: number
  /** Set when a row may be taller than `rowHeight`, for example with wrapped text. */
  measured?: boolean
  /** Up to this many rows are all in the document. */
  windowFrom?: number
  renderRow: (index: number) => ReactNode
  handle?: Ref<WindowedRowsHandle>
}

/** Rows of a long list. Past `windowFrom` only the ones near the visible part are rendered. */
export function WindowedRows({ count, scroller, rowHeight: usualHeight, measured = false, windowFrom = WINDOW_FROM, renderRow, handle }: WindowedRowsProps) {
  const rowHeight = usualHeight * useTextScale()
  const windowed = count > windowFrom
  const virtualizer = useVirtualizer({
    count,
    enabled: windowed,
    getScrollElement: () => scroller,
    estimateSize: () => rowHeight,
    overscan: 20,
  })

  useImperativeHandle(handle, () => ({
    scrollToRow: (index) => {
      const row = scroller?.querySelector<HTMLElement>(`[data-index="${index}"]`)
      if (windowed) virtualizer.scrollToIndex(index, { align: 'center' })
      else if (scroller && row) scrollWithin(scroller, row)
    },
  }))

  if (!windowed) {
    return Array.from({ length: count }, (_, index) => (
      <div key={index} data-index={index}>
        {renderRow(index)}
      </div>
    ))
  }
  return (
    <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map(({ index, start }) => (
        <div
          key={index}
          data-index={index}
          ref={measured ? virtualizer.measureElement : undefined}
          className="absolute left-0 top-0 min-w-full"
          style={{ transform: `translateY(${start}px)`, height: measured ? undefined : rowHeight }}
        >
          {renderRow(index)}
        </div>
      ))}
    </div>
  )
}
