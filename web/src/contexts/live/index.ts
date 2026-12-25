/** Live context: feeds of messages as they arrive. */

export { isGap, type FeedGap, type FeedLink, type FeedRow, type FeedSpeed, type LiveMessage } from './domain/feed'
export { FEED_LIMITS, LiveFeed, type FeedLimit, type FeedState } from './application/LiveFeed'
export { useLiveFeed } from './application/useLiveFeed'
export { streamFeed } from './application/streamFeeds'
export { liveBrowser } from './application/browser'
export { isFinalRefusal, lostPlace, retryDelay } from './application/reconnect'
