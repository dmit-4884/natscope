/**
 * Static help content for settings fields.
 * Keys follow `section.field` naming (e.g. `messages.fetchMethod`).
 */
interface HelpEntry {
  title: string
  body: string
}

export const HELP = {
  'messages.fetchMethod': {
    title: 'Fetch Method',
    body: `How messages are retrieved from NATS JetStream streams.

---

**Direct**
Asks for each message by its sequence number, several at a time. Creates no consumer on the server.

\`\`\`
Stream: ORDERS  (1,000,000 messages)

  GetMsg(seq=999500)
  GetMsg(seq=999501)
  ...
  GetMsg(seq=999550)

  → 50 messages, several requests at a time
\`\`\`

---

**Consumer** (default)
Creates a temporary ordered consumer with server-side subject filtering. The server sends only matching messages — no wasted bandwidth.

\`\`\`
Stream: ORDERS
  subjects: orders.us.*  orders.eu.*  orders.asia.*

  Consumer filter: "orders.eu.>"

  → Server sends only EU orders
\`\`\`

---

**When to use what?**
• **Direct** when your NATS user may not create consumers
• **Consumer** in every other case: it takes fewer requests

Both show the same messages, and Realtime follows this setting too. Whatever you choose, Natscope reads a work queue, an interest stream and a stream with a limited number of consumers without one.`,
  },
  'messages.defaultPageSize': {
    title: 'Default Page Size',
    body: `How many messages History loads at once: when you open a stream, and with each **Load more**. The default is 50.

Larger portions take more memory in the browser, smaller ones more clicks.`,
  },
  'messages.defaultDirection': {
    title: 'Default Direction',
    body: `The order of the messages in History.

**Backward** (default) — newest message first.
**Forward** — oldest message first.

A jump to a time reads oldest first whatever you choose here.`,
  },
  'messages.maxPayloadBytesInList': {
    title: 'Preview Payload Cap',
    body: `How much of each payload the list and the live view load. The rest stays on the server until you open the message and choose to load it.

\`\`\`
0      load every payload whole
4      the first 4 KB of each (default)
\`\`\`

A small cap keeps streams with large messages quick. History does not decode a protobuf message of more than eight times the cap until you open it.`,
  },
  'messages.detectTypes': {
    title: 'Detect Message Types',
    body: `Subject mappings always decide how a payload decodes. This setting covers binary payloads on subjects **no mapping matches**.

**Enabled** (default) — Natscope tries every message type of your enabled proto sources and decodes the payload when one type fits every byte and scores higher than every other type. The viewer marks such messages **Auto-detected**; save the guess as a mapping to make it permanent.
**Disabled** — unmapped binary payloads stay raw. Use **Detect type** in the viewer to guess one message at a time.

Natscope remembers the guess per subject, treating numeric and UUID tokens as wildcards, and forgets it when a schema reloads.`,
  },
  'live.maxDisplayRate': {
    title: 'Max Display Rate',
    body: `How many messages per second a live view starts with, in Realtime and in Subscribe. A view that is open keeps its rate, and the toolbar changes it for that view alone.

\`\`\`
0      no limit (default)
5      5 msg/s, readable while a busy stream runs
50     50 msg/s
\`\`\`

A message has to pass the filter first, so a rare message you look for is not skipped among many others. Messages over the limit are counted, and a line in the list marks the place of each run of them.

The limit is for the screen only. In Realtime the skipped messages stay in the stream, and History shows them. Core NATS keeps no copy of what Subscribe skips.`,
  },
  'display.density': {
    title: 'Density',
    body: `Row height and padding of the messages of a stream and of Subscribe. Other lists keep their size.

**Comfortable** (default) — 52px rows, more whitespace · ~12 messages visible on a 1080p screen.

**Compact** — 36px rows, tighter spacing · ~18 messages visible on a 1080p screen (+50%).`,
  },
  'display.defaultViewMode': {
    title: 'Default View Mode',
    body: `What you see when you first open a stream.

**History** (default) — paginated browse of stored messages, no live updates.
**Realtime** — immediately starts a live subscription; new messages stream in as they arrive.`,
  },
  'display.timestampFormat': {
    title: 'Timestamp Format',
    body: `How History shows when a message was received. Live views show the time to the millisecond.

**Relative** (default) — human-friendly, auto-updates ("3s ago", "2m ago").
**Absolute** — day, month, year and time ("22.12.26 14:05:09"), fixed at the message receive time.
**ISO 8601** — precise, copy-pasteable for log correlation.`,
  },
  'display.jsonIndentSize': {
    title: 'JSON Indent Size',
    body: `Indentation of the JSON tree of a message and of the JSON you copy from it.

**2 spaces** (default) — more compact, fits more on screen.
**4 spaces** — easier to read for deeply nested structures.`,
  },
  'display.autoScrollLive': {
    title: 'Auto-scroll Live',
    body: `Controls scroll behavior when new messages arrive in live mode.

**Enabled** (default) — the list scrolls to the top so the newest message is always visible.
**Disabled** — the list stays put and an "↑ N new messages" button appears over it. Click it to jump to the latest.

When enabled, scrolling down manually pauses auto-scroll. Scrolling back to the top re-enables it.`,
  },
  'publish.publishTimeoutSec': {
    title: 'Publish Timeout',
    body: `How long to wait for the NATS server to acknowledge a published message.

\`\`\`
You click "Publish"
  → message sent to NATS server
  → server writes to stream
  → server sends ACK back
  → total time must be < timeout

Timeout: 5s   →  strict, fails fast on slow servers
Timeout: 10s  →  balanced (default)
Timeout: 30s  →  tolerant, for slow/remote servers
Timeout: 60s  →  very tolerant, for unreliable networks
\`\`\`

If publishing fails with "timeout", increase this value. Common causes: high server load, network latency, slow disk I/O on the NATS server.`,
  },
} satisfies Record<string, HelpEntry>

export type HelpKey = keyof typeof HELP
