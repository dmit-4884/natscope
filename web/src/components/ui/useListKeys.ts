import { useEffect, useRef, useState } from 'react'

/** How long the letters typed one after another count as one search. */
const TYPEAHEAD_MS = 500

export interface ListItem {
  label: string
  disabled?: boolean
}

/**
 * The highlighted item of a list and the keys that move it, as in the lists of the browser: arrows go around the ends, Home
 * and End jump there, and letters look for an item that starts with them. Disabled items are passed over.
 */
export function useListKeys(items: readonly ListItem[]) {
  const [highlighted, setHighlighted] = useState(-1)
  const typed = useRef('')
  const typedTimer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(typedTimer.current), [])

  /** The first enabled item from `start` on, going around the end; -1 when all are disabled. */
  const find = (start: number, step: 1 | -1, fits: (item: ListItem) => boolean = () => true): number => {
    const count = items.length
    for (let i = 0; i < count; i++) {
      const index = (((start + i * step) % count) + count) % count
      if (!items[index].disabled && fits(items[index])) return index
    }
    return -1
  }

  const typeahead = (letter: string, from: number): number => {
    clearTimeout(typedTimer.current)
    typedTimer.current = setTimeout(() => {
      typed.current = ''
    }, TYPEAHEAD_MS)
    typed.current += letter.toLowerCase()
    // The same letter again goes on to the next item that starts with it.
    const repeated = [...typed.current].every((char) => char === typed.current[0])
    const search = repeated ? typed.current[0] : typed.current
    const start = repeated ? from + 1 : Math.max(from, 0)
    return find(start, 1, (item) => item.label.toLowerCase().startsWith(search))
  }

  /** Moves the highlight and returns the item it is on now, or null for a key that moves nothing. */
  const move = (event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>, from = highlighted): number | null => {
    const target = () => {
      switch (event.key) {
        case 'ArrowDown':
          return find(from + 1, 1)
        case 'ArrowUp':
          return find(from < 0 ? -1 : from - 1, -1)
        case 'Home':
          return find(0, 1)
        case 'End':
          return find(-1, -1)
        default: {
          const isLetter = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey
          // A space within a word is part of it; a lone one presses the item.
          if (!isLetter || (event.key === ' ' && typed.current === '')) return null
          const found = typeahead(event.key, from)
          return found === -1 ? from : found
        }
      }
    }
    const next = target()
    if (next !== null) setHighlighted(next)
    return next
  }

  return { highlighted, setHighlighted, move, first: () => find(0, 1), last: () => find(-1, -1) }
}
