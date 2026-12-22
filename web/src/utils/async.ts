/** Runs `fn` for every item, at most `limit` at a time. The first failure rejects, and no further item starts. */
export async function mapWithLimit<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let cursor = 0

  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++
      try {
        await fn(items[index], index)
      } catch (error) {
        cursor = items.length
        throw error
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}
