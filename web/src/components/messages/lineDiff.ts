import { diffJson, diffLines, type Change } from 'diff'

/** Edits after which the exact search gives up: its time grows with their square. */
const MAX_EDITS = 2_000

export interface LineDiff {
  changes: Change[]
  /** The texts differ too much to pair their lines, so the changed part is one block per side. */
  coarse: boolean
}

const splitLines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? []

/** Keeps the lines both texts start and end with, and shows what is between as one removed and one added block. */
function coarseDiff(a: string, b: string): Change[] {
  const left = splitLines(a)
  const right = splitLines(b)
  const shorter = Math.min(left.length, right.length)
  let head = 0
  while (head < shorter && left[head] === right[head]) head++
  let tail = 0
  while (tail < shorter - head && left[left.length - 1 - tail] === right[right.length - 1 - tail]) tail++

  const block = (lines: string[], added: boolean, removed: boolean): Change[] =>
    lines.length > 0 ? [{ value: lines.join(''), count: lines.length, added, removed }] : []
  return [
    ...block(left.slice(0, head), false, false),
    ...block(left.slice(head, left.length - tail), false, true),
    ...block(right.slice(head, right.length - tail), true, false),
    ...block(left.slice(left.length - tail), false, false),
  ]
}

/** Compares two texts line by line. For `json` a comma at the end of a line makes no difference. */
export function lineDiff(a: string, b: string, json = false): LineDiff {
  const options = { maxEditLength: MAX_EDITS }
  const changes = json ? diffJson(a, b, options) : diffLines(a, b, options)
  return changes ? { changes, coarse: false } : { changes: coarseDiff(a, b), coarse: true }
}
