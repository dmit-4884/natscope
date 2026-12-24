---
title: Publishing
description: Publish JSON or Protobuf messages with schema validation and custom NATS headers.
---

# Publishing

The **Publish** tab of a stream sends a message. Write raw JSON or text for plain subjects, or let
Natscope encode JSON into Protobuf binary when a [subject mapping](/guide/protobuf) resolves the message
type.

## Publish a message

1. Open a stream and go to the **Publish** tab.
2. Enter a **Subject Pattern**. When a mapping matches, the editor resolves the message type on its own.
3. Check the encoding. **AUTO** means that the mapping decides between JSON and Protobuf. Click **JSON** or **Protobuf**
   to choose yourself, and **Use the mapping** to go back.
4. Write the payload, or leave it empty for a message without a body. With a resolved Protobuf type you get
   field autocompletion and live validation.
5. Add NATS headers if you need them.
6. Click **Publish Message**, or press `Cmd+Enter` (`Ctrl+Enter` on Windows and Linux).

## Drafts

The form keeps your message while you look at other pages or connections: the subject, payload, headers,
encoding and JetStream options, per connection, stream and subject pattern. A reload brings it back. Each
browser tab has its own draft, and a new tab starts with the one saved last.

A message too large for the browser to store, a few megabytes, stays on screen with a warning that a reload
loses it. When the stream stops taking your subject or is deleted, the form says so and keeps your text for
you to copy.

## Schema validation

With a Protobuf type resolved, the editor validates as you type and shows **Schema valid**, **Schema
invalid** with a violation count, or **Validating…**. Fixing the violations before publishing beats
debugging a rejected message on the consumer side.

Natscope can also generate an example payload for any message type in the registry, which gives you a
correct skeleton to edit.

## Headers

Add any NATS headers as key/value pairs. They travel with the message and show up in the message viewer
alongside the payload.

## JetStream options

Below the headers, **JetStream options** set the headers for newer server features:

- **Message TTL** expires this one message, e.g. `30s` or `1h`. The stream needs per-message TTL (NATS 2.11+).
- **Counter increment** adds to the subject's running total on a counter stream (NATS 2.12+). The
  message goes out without a body, and the toast shows the new total.
- **Schedule this message** publishes to a target subject later: once at a time (NATS 2.12+), every
  interval, or on a cron expression with a time zone (NATS 2.14+). The stream needs message schedules
  on. Use one publish subject per schedule, such as `orders.schedule.42`. An interval or cron schedule runs for as
  long as its message is in the stream: delete that message on the **Messages** tab to stop it.

An option the stream or server cannot take is disabled with the reason next to it.

## What goes out

Natscope sends the text of the editor as typed, spaces and line breaks included. With a Protobuf type it encodes the
message for the mapping of the subject, in the framing the form names next to the type. If somebody changes that mapping
while your form is open, Natscope refuses the message, reads the new mapping and asks you to check the message again.

Paste a whole subject into the wildcard field, and the form fills in the part the wildcard stands for.

A stream with **No Ack** confirms no message. Natscope sends to it without waiting, and the history holds the message as
sent.

**Dynamic value helpers** such as `{{uuid}}` are filled in on every publish. In JSON a helper in quotes becomes part of the
string; without quotes `{{unix}}`, `{{unix_ms}}` and `{{random_int}}` stand for a number and the others for a string.
`{{date}}` and `{{time}}` follow the clock of your computer, `{{timestamp}}` is UTC.

`Cmd+S` (`Ctrl+S`) formats the JSON, `Cmd+Z` takes that back, and `Tab` leaves the editor.

## Publish timeout

**Settings → Preferences → Publish** sets how long to wait for the JetStream ack, like `10s` or `1m`.

## Templates and history

- Save the current draft with **Save as template**, or load a saved one from the **Templates** dropdown.
  See [Templates](/guide/templates).
- Every publish is logged. The **Publish History** panel sits on the right of this tab. See
  [Publish history](/guide/history).

## Send a stored message again

**Resend message** in the [message browser](/guide/messages) loads a message into this form with its subject, payload and
headers. As long as you leave the payload alone, Natscope sends the stored bytes, binary ones included. A notice above the
form tells you what an edit would lose, such as fields your schema does not declare, and **Restore the stored payload** takes
the edit back.

A placeholder such as `{{uuid}}` that came with the message stays as it is. **Fill in the placeholders** turns that off.

A header with several values keeps them all: add a row per value. The notice names the `Nats-*` headers it left out, because
a copied `Nats-Msg-Id` would make NATS drop the message as a duplicate.
