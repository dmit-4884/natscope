---
title: Live tail
description: Watch the messages of a stream arrive, with their numbers, Protobuf decoding, filters and a display rate.
---

# Live tail

Live tail is a mode of the **Messages** tab, not a separate screen. The toolbar carries a two-way switch:
**History** shows stored messages, **Realtime** shows new ones as the stream stores them.

Payloads decode on the fly. When you change a `.proto` source or a subject mapping while a live session
runs, Natscope decodes the messages that follow with it and says so. See [Protobuf](/guide/protobuf).

## Start a tail

1. Open a stream and go to the **Messages** tab.
2. Switch the toolbar toggle to **Realtime**.
3. Optional: open **Filters** and set a subject, a text in the payload or a header.

The filters select the same messages as in **History**. A subject is a NATS pattern such as `orders.*`, and
the NATS server applies it. When you change a filter, Natscope reads the stream again from where the tail
started, so messages the previous filter hid show up.

## Every message has its place

Natscope reads the messages from the stream itself, in order. A burst arrives late rather than with holes,
and each message has its number: open it, copy a link to it, delete it or step to its neighbors as in
**History**. A subject you add to the stream shows up without a restart.

When you leave the tail and come back, it goes on after the last message it had. This covers another page
of Natscope, a tab in the background, a NATS server or a Natscope that was down. If more than 10,000
messages came meanwhile, the tail passes over the oldest of them.

Wherever messages are missing, a line in the list says how many and why:

- the display rate skipped them
- they had left the stream before Natscope read them: a consumer took them, or they were deleted or expired
- too many came while the tail was away
- the stream was deleted and created again, so its numbers start anew

The line above the list counts the messages: received, hidden by the filter, skipped and shown.

## Work queues and interest streams

These streams drop a message once their consumers are done with it. Natscope reads them without a consumer,
so it takes nothing from yours. It also listens to the subjects of the stream: a message your
workers finish before Natscope can read it still shows, with a dash in place of its number, and is not in
**History**.

Natscope reads a stream with a limited number of consumers the same way. It does so for any stream when your account
has no consumer left, or when **Settings → Preferences → Messages → Fetch method** is **Direct**. Choose that when your
NATS user may not create consumers.

## Control the flow

Realtime mode adds these controls to the toolbar:

- **Pause** / **Resume**: hold the list still. The button counts the messages that wait.
- **Clear**: empty the list and start the counts anew
- **Display rate**: how many messages a second to show, up to **50 msg/s** or your own rate from
  Preferences. The filter comes first, so a rare message you look for is not skipped among many others. Your
  choice holds for this stream in this tab; Preferences and other tabs keep theirs.
- the number of messages the list keeps, from 25 to 1,000; older ones leave the list

**Settings → Preferences → Live** sets the display rate for new tails. Under **Display**, **Default view
mode** decides whether a stream opens in **History** or **Realtime**, and **Auto-scroll live** keeps the
list at the newest message.

## Many tabs

A browser opens six connections to one address, and every live view keeps one busy. Natscope lets a browser
have four live views at once, counting Realtime, Subscribe and live updates of KV buckets, so its pages
always open. One more tab says why it is not live. It becomes live when another one closes, or at once with
**Make it live here**, which ends the oldest live view.

A tab in the background lets go of its connection and connects again when you return.
