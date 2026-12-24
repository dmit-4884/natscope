export const LONG_WORD_CHARS = 20_000
/** Minified JSON has no spaces either, but its punctuation breaks it. */
const WORDS = /[^\s",:{}[\]]+/g

/** Tells whether a line has a word of LONG_WORD_CHARS or more. It runs on every key, so it reads each word once. */
export function hasLongWord(lines: Iterable<string>): boolean {
  for (const line of lines) {
    if (line.length < LONG_WORD_CHARS) continue
    for (const [word] of line.matchAll(WORDS)) if (word.length >= LONG_WORD_CHARS) return true
  }
  return false
}
