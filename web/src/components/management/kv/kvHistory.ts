export const KV_HISTORY_MIN = 1
export const KV_HISTORY_MAX = 64

export function kvHistoryError(history: number | undefined): string | undefined {
  if (history === undefined || (history >= KV_HISTORY_MIN && history <= KV_HISTORY_MAX)) return undefined
  return `History must be between ${KV_HISTORY_MIN} and ${KV_HISTORY_MAX}`
}
