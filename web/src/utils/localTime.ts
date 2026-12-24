/** Times typed on the clock of this computer: `YYYY-MM-DDTHH:mm`, as date and time inputs hold them. */

const MINUTE_MS = 60_000
/** By how much clocks are put back, in minutes. */
const SHIFTS = [30, 60, 120]

/** The moment the text stands for in epoch ms; null when it is empty or no time. */
export function parseLocalTime(text: string | null | undefined): number | null {
  const ms = text ? new Date(text).getTime() : NaN
  return Number.isNaN(ms) ? null : ms
}

export function toLocalInput(time: Date | number): string {
  const date = new Date(time)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  )
}

export function minutesAgoLocal(minutesAgo: number, now: Date = new Date()): string {
  return toLocalInput(now.getTime() - minutesAgo * MINUTE_MS)
}

/** Says that the clocks skip the typed time; the browser would silently take a later one. */
export function skippedTimeError(text: string | null | undefined): string | undefined {
  const ms = parseLocalTime(text)
  if (!text || ms === null || toLocalInput(ms) === text.slice(0, 16)) return undefined
  return `The clocks go forward that night and skip ${text.slice(11, 16)}. Pick another time.`
}

function utcOffset(ms: number): string {
  const minutes = -new Date(ms).getTimezoneOffset()
  const [hours, rest] = [Math.floor(Math.abs(minutes) / 60), Math.abs(minutes) % 60]
  return `UTC${minutes < 0 ? '-' : '+'}${hours}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`
}

/** Says which of the two a time is that comes twice, as on the night the clocks go back. */
export function repeatedTimeNote(ms: number | null): string | undefined {
  if (ms === null) return undefined
  const text = toLocalInput(ms)
  const isAt = (shift: number) => toLocalInput(ms + shift * MINUTE_MS) === text
  const which = SHIFTS.some(isAt) ? 'first' : SHIFTS.some((shift) => isAt(-shift)) ? 'second' : undefined
  return which && `The clocks go back that night, so ${text.slice(11)} comes twice. This is the ${which} one, ${utcOffset(ms)}.`
}
