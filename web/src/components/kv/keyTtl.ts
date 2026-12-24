export function keyTtlRaisedTo(ttlNs: number | undefined, markerNs: number | undefined): number | undefined {
  if (ttlNs === undefined || !markerNs || ttlNs >= markerNs) return undefined
  return markerNs
}
