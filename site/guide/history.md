---
title: Publish history
description: Every publish is logged with its subject, encoding, payload and result.
---

# Publish history

Natscope logs every message you publish to a stream, sent again or not, and every attempt that failed. There is
nothing to set up and nothing to turn on. Messages sent over core NATS stay out of it: those from
[Subscribe](/guide/subscribe) and the requests of [Request / Reply](/guide/request-reply). Each entry
records the subject, the encoding, the payload and the result. Natscope keeps the last 1,000 entries, for all
connections and streams together, and drops older ones.

## Where it lives

Open the **Publish** tab of any stream. The **Publish History** panel sits in the right-hand side panel,
the same slot the message viewer uses on the other tabs.

## Find an entry

- Toggle between **Current Stream** and **All Streams** to widen or narrow the scope.
- Type in the search box to filter by subject or payload text. The panel opens with the 200 newest entries; a search
  covers all of them, and **Show older ones** lists the rest.

## Reuse an entry

An entry keeps the first 4 KB of a payload. A message up to that size has two actions:

- **Load into form**: put its subject, payload and headers back into the publish form, ready to send
  again or edit first. The toast offers **Undo** for what was in the form before.
- **Copy payload**: copy the body to the clipboard

To turn a recurring entry into a named preset, load it into the form and click **Save as template**. See
[Templates](/guide/templates).

## Storage

History lives in the local SQLite database with the rest of your workspace, so it survives restarts and
stays on your machine. See [Data locations](/reference/data-locations).
