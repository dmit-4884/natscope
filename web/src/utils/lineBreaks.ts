/** A line break other than \n, which is the only one a <textarea> keeps. */
const FOREIGN_BREAK = /\r\n?/g
const ANY_BREAK = /\r\n|\r|\n/g

/** The text the way a <textarea> shows it. */
export function shownText(text: string): string {
  return text.replace(FOREIGN_BREAK, '\n')
}

/** Where the character number `index` of the shown text begins in the text itself. */
function placeIn(text: string, index: number): number {
  let place = 0
  for (let i = 0; i < index; i++) place += text[place] === '\r' && text[place + 1] === '\n' ? 2 : 1
  return place
}

/**
 * The text after an edit in a <textarea> that showed it and shows `shown` now. An edit replaces one piece, so the line
 * breaks around it stay what they were, and those typed or pasted become like the first one of the text.
 */
export function editText(text: string, shown: string): string {
  if (!text.includes('\r')) return shown
  const before = shownText(text)
  const shorter = Math.min(before.length, shown.length)
  let start = 0
  while (start < shorter && before[start] === shown[start]) start++
  let end = 0
  while (end < shorter - start && before[before.length - 1 - end] === shown[shown.length - 1 - end]) end++

  const [style] = text.match(ANY_BREAK)!
  const typed = shown.slice(start, shown.length - end).replace(/\n/g, style)
  return join(join(text.slice(0, placeIn(text, start)), typed), text.slice(placeIn(text, before.length - end)))
}

/** A \r and a \n that come together only now would turn from two line breaks into one. */
function join(left: string, right: string): string {
  return left.endsWith('\r') && right.startsWith('\n') ? `${left.slice(0, -1)}\n${right}` : left + right
}

const BREAK_NAMES: Record<string, string> = { '\r\n': 'Windows line breaks (CRLF)', '\r': 'old Mac line breaks (CR)', '\n': 'Unix line breaks (LF)' }

/** Tells how an editor treats the line breaks of a text; null for the usual ones. */
export function describeLineBreaks(text: string): string | null {
  if (!text.includes('\r')) return null
  const [first, ...others] = new Set(text.match(ANY_BREAK))
  return others.length === 0
    ? `This value has ${BREAK_NAMES[first]}. They stay, and new lines get them too.`
    : `This value mixes ${[first, ...others].map((style) => BREAK_NAMES[style]).join(' and ')}. Each stays where it is, and new lines get the first kind.`
}
