---
title: Messages
description: Browse, filter, search and export JetStream messages.
---

# Messages

The **Messages** tab is where you read a stream. It opens in **History** mode: a paginated list of stored
messages, newest first. Click a row and the side panel shows its NATS headers, timing and payload.

The same tab flips to **Realtime** for live tailing. See [Live tail](/guide/live-tail).

## Filter and search

Click **Filters** in the toolbar to open the filter panel:

- **Subject**: a NATS pattern. `*` matches one token, a trailing `>` matches one or more.
- **Payload Search**: text the decoded or raw payload must contain, ignoring case. Paste what you copied from the
  page: whitespace around `:`, `,` and brackets does not count, and `id : ord-1` finds `"id":"ord-1"`. A payload is
  decoded for the search as it is in the list, through a [Protobuf mapping](/guide/protobuf) or a detected type.
  Turn on **Regular expression** to match an RE2 expression as written, against the stored payload and against the text
  **Copy JSON** gives; start it with `(?i)` to ignore case.
- **Header**: a header the message must carry, as `X-Trace` or `X-Trace=abc`. The name ignores case, a value must
  match exactly; for a header sent several times, any one of its values does, as do all of them as shown, joined by `, `.
- **Start Sequence**: begin the listing at a stream sequence.
- **Start Date & Time**: jump to the first message published at or after a timestamp. Quick chips:
  **Now**, **1h ago**, **24h ago**, **7d ago**.
- **Stop at Sequence** and **Stop at Date & Time**: where the search ends, in reading order. In a list that goes from
  new to old, the stop has the smaller number.

**Apply** runs the filter, **Reset** clears it. A mistake shows under its field and keeps **Apply** off. Active filters
show as chips above the list.

With both a start sequence and a start time, Natscope searches from the later of the two.

### Search the whole stream

Payload Search, Header and the stop points search the stream on the server instead of filtering the loaded page. The
server reads from the start point in the list's order: newest first by default, oldest first after a jump to a time.
It applies the subject filter itself and decodes Protobuf only when a payload does not match as stored.

A line above the list shows how many messages the search read and how many matched, with a **Stop** button. One search
reads at most 100,000 messages, runs at most 20 seconds and returns at most 500 matches, so a busy cluster never gets an
unbounded scan. When it reaches one of these limits, or you stop it, **Search further** continues from where it stopped
without skipping or repeating a match, and it counts no message twice. The arrow keys
in the message details step through the matches.

A search reads the stream the same way as the list, see [Paging and direction](#paging-and-direction).

## What the list shows

Natscope reads the list again when you come back to the stream, after a deletion and on **Refresh**. Coming back to the
browser tab does it too, as long as you have loaded no more than the first page.
It keeps the pages you loaded and your place in them. The open message follows: a new schema decodes it anew, and a notice
tells you when it left the stream.

The address of an open message holds its number and its time. If the stream was deleted and created again, or the connection
leads to another server, the same number stands for another message. Natscope says so and does not open that one in its place.

The arrow keys step through the messages. Past the last row they load the next page.

## Read a payload

The payload viewer has several views of the same bytes:

- **Decoded** when a [Protobuf mapping](/guide/protobuf) matches the subject, or
  [type detection](/guide/protobuf#type-detection) recognizes the payload
- **JSON** for a JSON payload
- **Raw**: the text and the Base64 of the payload
- **Hex**, in the layout `xxd -r` reads back
- **Wire**, the Protobuf fields read without a schema; hidden for readable text

The list cuts long payloads. **Copy** loads the rest first and puts the whole payload on the clipboard. Bytes that are not
UTF-8 have no text to copy, so take Base64 or Hex for those.

NATS headers sit alongside the payload, sorted by name. A header sent several times lists each of its values.

## Paging and direction

The toolbar page-size dropdown offers 25, 50, 100, 250 and 500 messages per page. Paging works forward
and backward from any sequence. A page is full as long as the stream has messages for it: Natscope passes over
the numbers of deleted and consumed messages, so you find a job stuck in a work queue however many came after it.
**Settings → Preferences → Messages** sets the defaults for both.

Natscope reads through a short-lived consumer, or message by message when you set **Fetch method** to **Direct**. It
reads these message by message too:

- a work queue and an interest stream, whose consumers decide what the stream keeps
- a stream with a limited number of consumers, so that Natscope takes no place from your applications
- any stream of an account that has no consumer left

To read message by message, your NATS user needs the right to publish to `$JS.API.STREAM.MSG.GET.<stream>`, or to
`$JS.API.DIRECT.GET.<stream>` for a stream with direct access.

## Compare two messages

**Diff** turns on compare mode. Select two messages and Natscope shows a field-level diff of their
payloads, so you can see what changed between two events on the same subject. The window counts the differences, steps from
one to the next and folds the unchanged lines between them.

## Export

**Export** writes messages to **JSON**, **NDJSON** or **CSV**. The **full-range** scope walks the whole
stream server-side with complete payloads (no preview truncation), showing a progress bar you can
cancel. Leaving the page stops the export too, and natscope saves what it has read by then. With filters on, this scope
exports what they let through, and the dialog lists them.

Times are UTC: `timestamp` in ISO 8601 for JSON and NDJSON, and a `time_utc` column that spreadsheets sort for CSV.

Each message names its `encoding`: `json`, `protobuf`, `text` or `base64`. When a Protobuf payload
[decodes in part](/guide/protobuf#read-a-payload), the file holds the decoded fields, the reasons in `decode_problems`
and the stored bytes in `raw_base64`. A payload that is no such message goes in as it is stored, with the reason.

If the stream drops messages while the export reads it, natscope names the sequences that are not in the file.

## Act on a message

- **Resend message** loads a message back into the [publish form](/guide/publish#send-a-stored-message-again) with its
  subject, payload and headers.
- **Delete** removes a message by sequence, with an optional secure erase.
- **Bookmark** marks a message so you can find it again. Press the star, or **B** on its row, and add a note in the side
  panel.

## Bookmarks

**Bookmarks** in the sidebar lists the marked messages of the connection. Search them by note, subject, stream or number,
click one to open it, and click its note to edit it. The star in the toolbar of a stream opens the list for that stream.

Natscope keeps bookmarks in its own database, so your tabs and browsers share them and a read-only connection has them too.
A bookmark belongs to the stream it was made in. After somebody deletes that stream and creates it again, the bookmark stays
in the list, marked as lost. Deleting the connection deletes its bookmarks, and a workspace export leaves them out.
