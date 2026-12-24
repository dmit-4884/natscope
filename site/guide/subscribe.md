---
title: Subscribe
description: Watch any NATS subject over core NATS, with wildcards, per-subject counters, search, mute, resend and reply.
---

# Subscribe

**Subscribe** in the sidebar listens to any subject over core NATS. It needs no stream: you see what
is published from the moment you subscribe, and nothing is stored. To read messages a stream already
holds, use [Messages](/guide/messages) or the [live tail](/guide/live-tail) of that stream instead.

## Start a subscription

1. Open **Subscribe** in the sidebar, or press `Cmd+K` and pick **Go to Subscribe**.
2. Type a subject and press `Enter`, or click **Subscribe**. The subscription starts at once.
   `orders.*` matches one token, `orders.>` everything below `orders`.
3. To listen to more subjects, type the next one and press `Enter` again. Each subject becomes a chip.

One click on a suggestion under the field also starts the subscription: subjects you subscribed to
before, subjects of your streams, all messages (`>`), JetStream advisories, and all JetStream events.
`Backspace` in the empty field removes the last chip. Natscope keeps the subjects and recents per
connection.

NATS delivers every subject to `>`, but Natscope hides subjects that start with `$` (`$JS`, `$SYS`,
`$KV`, `$SRV`, …), `_INBOX` and the connection's own inbox prefix under a wildcard that doesn't name
them. Subscribe to them by name, for example `$JS.EVENT.>`, to see them.

## The feed

Messages show up newest first with their subject, time and a one-line preview of the payload: the
decoded JSON when a [subject mapping](/guide/protobuf) matches, the text otherwise. The **request** label
marks a message whose sender waits for a reply. A message a stream stores has no such label: the stream has
already confirmed it to the sender. **partly decoded** marks a Protobuf payload whose preview lacks something;
its tooltip and the viewer say what. Click a message to open it in the same viewer as stream messages; the
details close with the × in their corner.

A message that matches several of your subjects, such as `orders.created` under both `orders.>` and
`>`, shows up once and is counted once. A plain NATS client with overlapping subscriptions would get one
copy per subscription.

Core NATS keeps no copy, so what the feed misses is gone. A line in the list marks every such place at once:
messages over the display rate or messages that came faster than Natscope could pass them on, with their
number, and the time when nobody was listening, because the tab was in the background, you stopped or changed
the subscription, or a connection was down.

The line under the toolbar says how many messages arrived, how many were skipped, how many the feed keeps
and how many match the search. Next to it, a counter per subject; click one to show only that
subject, or click its eye to **mute** it. Muted subjects stay out of the feed and the counters until you
unmute them, and they do not use up the display rate. Muting or unmuting restarts the subscription, and
messages published in that moment are missed, as core NATS keeps no copy.

- **Search** filters the received messages by subject and payload text.
- **Pause** freezes the feed; messages keep arriving in the background, and **Resume** shows how many
  wait. Of those, the feed keeps as many of the latest as the list holds.
- **Clear** empties the feed and the counters.
- **Options → Messages to keep in the list** sets how many of the latest messages the feed holds, from 25
  to 1,000.
- **Options → Show at most** limits the messages shown per second; the server skips the rest, does not
  queue them, and marks their place in the list. It applies to this subscription only, and changing it restarts
  the subscription. While a limit is on, the **Options** button names it.

**Stop** ends the subscription and keeps the messages on screen; **Subscribe** listens again and adds to
them.

A dot next to **Subscribe** in the sidebar shows that it is listening (amber while it reconnects). The
subscription ends when you open another page or press **Stop**; the messages stay on screen, and
**Subscribe** picks up from there. Switching to another connection drops them.

## Resend and reply

**Resend** in the viewer opens the message in a dialog where you can change the subject, payload and
headers, and publishes it over core NATS. The dialog names the stream that stores the subject, if there is
one. A JSON or text payload starts out byte for byte as it arrived;
a Protobuf payload is shown as JSON and encoded again with its mapping. `Nats-*` headers, which the
server manages, are left out. The feed keeps the first 64 KB of a message; a bigger one cannot be resent
intact, so **Resend** is off for it.

A message published as a request carries a reply subject. **Reply** answers it: the dialog fills in
the reply subject, and you write the payload. **Encode as** sends it as text or as a Protobuf message; for a
decoded `GetInvoiceRequest` it starts with `GetInvoiceResponse`. Only the first reply counts, and the requester waits only
until its own timeout, so send the reply soon. Messages a JetStream push consumer delivers carry a
`$JS.ACK…` reply subject; answering it would acknowledge the message, so **Reply** is off for them. It is
off for messages a stream stored too, as nobody waits for an answer.

## Permissions

If your NATS user may not subscribe to a subject, its chip shows a lock and **no permission**, and the
other subjects keep working. A subject you may subscribe to still arrives when a wildcard covering it,
such as `orders.>` over `orders.created`, is refused. When every subject is refused, the feed names the
missing permissions. Publishing from **Resend** or **Reply** to a subject you may not publish to names
the missing permission in the dialog.

When your permissions deny only part of a wildcard, for example `secret.>` under `>`, the server accepts
the subscription and silently leaves the denied subjects out. Nothing tells Natscope about it, so those
subjects don't show up.
