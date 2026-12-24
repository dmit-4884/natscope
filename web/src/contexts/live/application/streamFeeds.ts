import { LiveFeed } from './LiveFeed'

/** The feeds of the streams looked at last keep their messages while other pages are open. */
const MAX_FEEDS = 3
const DEFAULT_LIMIT = 50

const feeds = new Map<string, LiveFeed>()

/** The feed of a stream in this tab. */
export function streamFeed(connectionId: string, streamName: string): LiveFeed {
  const key = `${connectionId}/${streamName}`
  const feed = feeds.get(key) ?? new LiveFeed(DEFAULT_LIMIT)
  feeds.delete(key)
  feeds.set(key, feed)
  for (const oldest of feeds.keys()) {
    if (feeds.size <= MAX_FEEDS) break
    feeds.delete(oldest)
  }
  return feed
}

/** The connection is gone, or leads to another server now. */
export function dropStreamFeeds(connectionId: string): void {
  for (const key of feeds.keys()) if (key.startsWith(`${connectionId}/`)) feeds.delete(key)
}
