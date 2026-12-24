const AROUND_PUNCTUATION = /\s*([:,{}[\]])\s*/g

const tighten = (text: string) => text.replace(AROUND_PUNCTUATION, '$1')

/**
 * Looks for a text in payloads the way the server search does: case never counts, and neither does the whitespace around
 * JSON punctuation, because the same JSON is stored on one line and shown on many. Without quotes in the text, those of the
 * payload do not count either: the tree shows names and values without them.
 */
export function payloadTextMatcher(query: string): (payload: string) => boolean {
  const text = query.trim().toLowerCase()
  if (!/[:,{}[\]]/.test(text)) return (payload) => payload.toLowerCase().includes(text)
  const wanted = tighten(text)
  return (payload) => {
    const lower = payload.toLowerCase()
    return tighten(lower).includes(wanted) || (!text.includes('"') && tighten(lower.replace(/"/g, '')).includes(wanted))
  }
}
