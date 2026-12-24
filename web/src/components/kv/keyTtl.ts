/**
 * What NATS makes of a key TTL shorter than the marker of the bucket, for the marker of an earlier expiry not to outlive the
 * key. A bucket that keeps one revision per key has no such marker beside a new value, so there the TTL holds.
 */
export function keyTtlRaisedTo(ttlNs: number | undefined, markerNs: number | undefined, history: number): number | undefined {
  if (ttlNs === undefined || !markerNs || ttlNs >= markerNs || history <= 1) return undefined
  return markerNs
}
