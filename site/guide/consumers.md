---
title: Consumers
description: See every JetStream consumer and what holds it back, follow a message to its consumers, and create, edit, pause and resume consumers.
---

# Consumers

Natscope supports both pull and push consumers, durable and ephemeral.

## All consumers at once

**Consumers** in the sidebar lists every consumer on the connection, across all streams. Each row shows what the consumer
has not delivered yet (**Pending**), what waits for an ack out of the most it allows (**Waiting for ack**), how many
unacknowledged messages went out more than once (**Redelivered**) and when it last delivered. Stuck consumers come first,
then the ones with the most pending messages.

The **Status** column names the problem in plain words. Hover a badge for the details.

| Badge | Means |
|---|---|
| **Ack limit reached** | As many messages wait for an ack as max ack pending allows, and the ack wait has passed since the last ack. The server delivers nothing new until clients ack or the ack wait runs out. |
| **At its ack limit** | The same limit, but the last ack is recent, or younger than the ack wait. The details give its age, as clients with a long ack wait may be at work or gone. |
| **Filter matches nothing** | None of the filters matches a subject of the stream, so no new message reaches the consumer. |
| **No subscriber** | A push consumer has messages to deliver and nobody subscribes to its deliver subject. |
| **Nobody pulling** | A pull consumer has messages to deliver, no pull request waits, and no client pulled in the last minute, or since the server started. |
| **Gave up on messages** | Messages ran out of delivery attempts (max deliver) without an ack. The consumer does not deliver them again. |
| **Redelivering** | Messages still wait for an ack, and some were delivered again: a client rejected them or missed the ack wait. |
| **Losing messages** | The stream dropped messages this consumer had not reached, and keeps dropping: it is at least 90% full or has a max age. |
| **May lose messages** | The stream is at least 90% full and drops its oldest messages, and the next message for this consumer is among the oldest tenth. |
| **Starts later** | The consumer starts at a sequence the stream has not reached yet. |
| **Paused** | Delivery is paused until the time shown. |

Natscope raises **May lose messages** and **Losing messages** only for a consumer that sees the whole stream: one without a
filter, or whose filter takes every subject of the stream. For a filtered consumer the server does not say which of the
dropped messages were on its subjects.

A consumer with nothing wrong is **Catching up** while it has work left, and **Caught up** when it has none.

The page reads the consumers every 5 seconds; turn **Auto-refresh** off to freeze the numbers. **Problems only** hides the
healthy consumers, the filter matches consumer names, streams and filter subjects, and the download button exports the
list as CSV or JSON in the order shown. The rows keep their places while the pointer is over them. Stuck consumers come first; click a column header to sort by it instead, and click it again to
reverse the order. Click a row to open the consumer on its stream; Cmd/Ctrl-click or middle-click opens it in a new tab.
The address keeps the filter, **Problems only** and the order, so Back returns you to the same list.

The server keeps the time of the last delivery in memory only, so after a server restart **Last delivery** says **unknown** until the
consumer delivers again. Natscope's own short-lived consumers, which it creates to read streams, are left out.

If the NATS user may not list the consumers of some streams, the page says which streams are missing and which
permission the server refused. If it may not list streams at all, the page names that permission instead.

## Where a consumer is

The view of a consumer starts with **What holds it back** when one of the problems above applies. **Where it is** shows:

- **Oldest waiting for ack**: the first delivered message no client acknowledged. The consumer cannot move its ack floor
  past it. With a delivery limit, it may instead be a message that ran out of delivery attempts: the server reports no
  floor past such a message until every later one is acknowledged.
- **Next to deliver**: the next new message for the consumer. Redeliveries of unacknowledged messages go out before it.
- How far the consumer delivered, and up to where every message is done in order.
- Which messages left the stream before the consumer reached them, when that happened and the consumer sees the whole
  stream.

**Open** shows the message on the stream's **Messages** tab. Natscope reads these messages straight from the stream, so
looking at them does not deliver or acknowledge anything.

## What happened to a message

The details of a stream message have a **Consumers** line: how many consumers are done with it, got it and still owe an
ack, or have not received it yet. Expand it to see each consumer:

- **Done**: acknowledged, terminated by a client, or out of delivery attempts; the server does not report which. Once no
  message waits for an ack, every delivered message counts as done.
- **Waiting for ack**: delivered, not acknowledged yet. With explicit acks a client may have acknowledged it out of order,
  which the server does not report per message.
- **Not delivered yet**: still in line for this consumer
- **Skipped**: the consumer starts after this message, so it never gets it
- **Delivered**: delivered to a consumer that does not use acks
- **… or skipped**: the consumer started from the last message, or the last message per subject, so a message from
  before it was created may have been skipped instead

Consumers whose filter leaves the subject out are counted separately.

Once the message has left the stream, the positions of the consumers tell nothing about it, and the line says that
instead.

## Create a consumer

1. Open a stream, go to the **Consumers** tab.
2. Click **New** above the list, or **Create New Consumer** next to it.
3. Fill in the config and save.

An **Ephemeral** consumer may go without a name; NATS chooses one, and removes the consumer once nobody has used it for the
inactive threshold. With a **Deliver Subject** the consumer becomes a push consumer, and the form shows the settings of push
delivery in place of the pull limits and priority groups.

**Backoff** takes the place of **Ack Wait**: NATS uses the first interval for it, so the form closes that field while there is
a backoff.

Natscope names what NATS would refuse next to the field, and warns about what NATS accepts without a word: a filter that
matches no subject of the stream, or a start sequence the stream has not reached.

## Edit a consumer

Select a consumer, change the fields, and save. Natscope shows **Confirm Consumer Configuration
Changes** with a field-level diff before it sends anything to the server. If somebody changed the consumer
since you opened the form, Natscope saves nothing and names the changed fields. If somebody deleted it, your input stays and you
can create the consumer again with it.

NATS does not change the name, the policies for delivery, replay and acks, max waiting, flow control, the idle heartbeat or the
storage of an existing consumer; the form locks them. A push consumer can move to another deliver subject.

## Pause and resume

**Pause** stops delivery until a chosen time. Paused consumers carry a paused-until badge in the list.
**Resume** lifts it early. Needs NATS 2.11+.

## Reset

**Reset** clears the delivery state so unacknowledged messages are delivered again, without deleting the
consumer. Leave the sequence empty to keep the ack floor, or enter a stream sequence to replay from it.
Replaying from a sequence works for consumers that deliver all messages or start at a sequence or time.
Needs NATS 2.14+.

## Priority groups

Pull consumers can split work between clients through priority groups (NATS 2.11+). Set them in the
**Priority Groups** section of the form:

- **Pinned client** sends every message to one client until it stays idle longer than the pinned TTL
- **Overflow** serves a client only when the others fall behind
- **Prioritized** prefers clients with a lower priority number (NATS 2.12+)

The consumer view shows which client each group is pinned to. **Unpin** releases it, so the next pull
request gets pinned instead.

## Delete

Deleting a consumer deletes its position too: one created again under the same name starts anew. The confirmation shows how many
messages wait for the consumer. Turn that prompt off under **Settings →
Preferences → Behavior**.

## Copy as `nats` CLI

**Copy as nats CLI** turns the selected consumer into a `nats consumer add` command that asks no questions, for a terminal or a
script. Settings without a flag, such as a backoff or a start time, go along as JSON.
