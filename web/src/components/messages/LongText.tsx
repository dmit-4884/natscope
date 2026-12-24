import { useMemo, useState } from 'react'
import { WindowedRows } from '../common/WindowedRows'

/** The browser lays a text out as a whole, so a long one comes in pieces, and only those in view are in the page. */
const PIECE_CHARS = 2_000
const LINE_PX = 16
const CHARS_PER_LINE = 80

function piecesOf(text: string): string[] {
  const pieces: string[] = []
  for (let at = 0; at < text.length; ) {
    let end = Math.min(at + PIECE_CHARS, text.length)
    // Not between the two halves of an emoji.
    if (end < text.length && text.charCodeAt(end) >= 0xdc00 && text.charCodeAt(end) <= 0xdfff) end++
    // A piece ends its line, so better where the text does.
    const newline = text.lastIndexOf('\n', end - 1)
    if (end < text.length && newline > at) end = newline + 1
    pieces.push(text.slice(at, end))
    at = end
  }
  return pieces
}

export function LongText({ text, label }: { text: string; label: string }) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const pieces = useMemo(() => piecesOf(text), [text])
  return (
    <div
      ref={setScroller}
      tabIndex={0}
      role="region"
      aria-label={label}
      className="bg-surface-primary p-3 rounded border font-mono text-xs leading-4 break-all max-h-64 overflow-auto whitespace-pre-wrap"
    >
      <WindowedRows
        count={pieces.length}
        scroller={scroller}
        rowHeight={(PIECE_CHARS / CHARS_PER_LINE) * LINE_PX}
        windowFrom={20}
        measured
        renderRow={(index) => <div>{pieces[index].replace(/\n$/, '') || '\u00a0'}</div>}
      />
    </div>
  )
}
