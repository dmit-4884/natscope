/** Live context: feeds of messages as they arrive. */

export { isGap, type FeedCounts, type FeedGap, type FeedLink, type FeedRow, type FeedSpeed, type LiveMessage } from './domain/feed'
export { FEED_LIMITS, LiveFeed, type FeedLimit, type FeedState } from './application/LiveFeed'
export { useLiveFeed, type LiveConditions, type LiveSource } from './application/useLiveFeed'
export { dropStreamFeeds, streamFeed } from './application/streamFeeds'
export { liveBrowser } from './application/browser'
