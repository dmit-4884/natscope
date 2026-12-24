---
title: Streams
description: Create, inspect and edit JetStream streams from the Natscope sidebar.
---

# Streams

The sidebar lists every JetStream stream on the connected server. Selecting one opens a stream view with
five tabs: **Messages**, **Config**, **Consumers**, **Relations** and **Publish**.

You can create a stream, edit its config, purge it, seal it and delete it without dropping to the
`nats` CLI.

## Find and arrange streams

The sidebar loads only stream names, so it stays quick with thousands of streams. It shows the first 12;
**Show more** reveals 50 more at a time. The same tools work in the **KV Stores** and **Object Store**
sections.

- **Filter** narrows the list to names that contain the text you type.
- The **star** next to a name pins it to the top of the section.
- **Drag** a name to reorder it, or focus it and press `Alt+↑` / `Alt+↓`. Reordering is off while a
  filter is active. **Reset to A–Z order** in the list menu drops the manual order and keeps your pins.

Pins and order are saved per connection in Natscope's own database, so they survive reloads and restarts
and show up in all your tabs. Deleting the connection removes them.

The list is read again when you come back to the browser tab. **Refresh** next to the filter reads it at once.

## Create a stream

Click the **+** next to **Streams** in the sidebar. The **Create New Stream**
page offers two editing modes:

- **Form View**: every config field as a form control
- **JSON View**: paste or edit the raw stream config

The form covers every setting of a stream, from its subjects and limits to sources, placement and metadata.
The JSON view uses the names of the NATS config. Paste what `nats stream info --json` or **Copy JSON** gives you, as a whole or
only its `config`. Click **Create Stream** when you are done.

A stream needs subjects, sources or a mirror. To enter several subjects at once, paste the list into an empty subject field: each
one gets a field of its own. Limits take a number from 1, or `-1` for no limit.

Natscope checks the rules of NATS while you type. The button stays off and names the first setting to change, such as a duplicate
window longer than Max Age. If NATS still refuses the stream, its answer appears at the field it is about, and an overlap of
subjects names the stream that already has them.

Number fields read `1000000`, `1,000,000` and `1e6` alike. Durations are written like `30s`, `5m`, `1h30m` or `7d`, in the JSON
view too; a plain number there counts as nanoseconds, as in the NATS config. Natscope points out what it cannot read and keeps
the view open until you fix it.

### Newer JetStream options

| Option                   | Needs      | Notes                                                                        |
|--------------------------|------------|------------------------------------------------------------------------------|
| Allow Per-Message TTL    | NATS 2.11+ | Can be switched on later, never off                                          |
| Delete Marker TTL        | NATS 2.11+ | Leaves a marker when Max Age removes a subject's last message; not on mirrors |
| Atomic Publish           | NATS 2.12+ | Batch publishes that commit together                                         |
| Counter Stream           | NATS 2.12+ | Set at creation only; every message carries `Nats-Incr`                      |
| Allow Message Schedules  | NATS 2.12+ | Can be switched on later, never off; no sources or mirror                    |
| Persist Mode: Async      | NATS 2.12+ | Set at creation only; file storage, one replica                             |
| Allow Fast Batch Publish | NATS 2.14+ | High-throughput batch publishing                                             |

Natscope reads the server's JetStream API level when it connects. An option the server cannot handle
stays visible but disabled, and its hint names the NATS version it needs. **Server information** in the
header lists what the connected server supports.

## Inspect and edit config

The **Config** tab shows the current stream configuration and lets you edit it in place. Saving opens a
diff first: **Confirm Stream Configuration Changes** shows what the stream will hold, including what NATS sets by itself.

A lower limit deletes the messages above it as soon as you save, and so does Interest retention for messages no consumer waits
for. The dialog counts them and asks for the name of the stream.

| What an existing stream takes                                                         | Settings                                                              |
|---------------------------------------------------------------------------------------|-----------------------------------------------------------------------|
| Never changes                                                                         | Name, Storage, First Sequence, Counter Stream, Persist Mode, Mirror   |
| Can be turned on, never off                                                           | Deny Delete, Deny Purge, Allow Per-Message TTL, Allow Message Schedules |
| Changes between Limits and Interest only                                              | Retention                                                             |
| Changes in a cluster                                                                  | Replicas                                                              |

Everything else can change at any time. Settings of a newer NATS that Natscope does not know stay as they are when you save.

**Duplicate Window** cannot be turned off: `0` means the default of the server, 2 minutes or Max Age if that is shorter. The least
is 100ms.

An edit you leave unfinished waits for you, and the form says so when you return. If somebody changed the
stream in the meantime, the form names the fields. Those you did not touch show the new values, and a list such as the subjects keeps the entries of both. When the change
comes in right before you confirm, Natscope saves nothing, names the changed fields and lets you check again.

## Relations

The **Relations** tab draws how messages move between streams, with the open stream highlighted. Upstreams sit
on the left and data flows to the right:

- **Source** (orange): a stream collects messages from one or more streams, optionally filtered or with subject
  transforms.
- **Mirror** (blue): a stream keeps an exact copy of another one, sequence numbers included.
- **Republish** (violet): a stream republishes stored messages to a subject. The link points at every stream whose
  subjects capture that subject, or at the subject itself when none does.

Each card shows the stream's messages, size, subjects, replicas, storage, retention and consumers. Click a card to
center the graph on that stream. KV and object store buckets appear as their `KV_` and `OBJ_` streams.

Click a link's label for its details: filter subjects and transforms, start sequence or time, the external API
for cross-account or cross-domain links, lag, when the upstream was last heard from, and the last error the
server reported. A red dashed link has an error; a dashed link has never reached its upstream. Drag the details
panel by its header to move it, double-click the header to dock it again, and press `Esc` to close it.

**Fit to view** shows the whole graph. With eight streams or more, **Find a stream** brings one to the middle by its name and
lists those with a broken link first.

Some upstreams cannot be shown as streams:

- A dashed card with a globe is a stream in another account or JetStream domain.
- A red card is a source or mirror whose stream does not exist on this connection.

**Depth** limits how many links away from the open stream the graph reaches. Click a type in the legend to hide
its links. Drag or use the arrow keys to pan. Scroll or press `+` and `-` to zoom, and press `0` to fit the graph.

## Purge, seal, delete

The **Config** tab holds the destructive actions:

- **Purge**: drop messages, keep the stream. Purge everything, or scope it by subject, by sequence, or
  to keep the last N messages.
- **Seal**: make the stream read-only for good
- **Delete**: remove the stream

Each one asks for the name of the stream. The dialog names the connection and says what is lost: how many messages a purge with
these options removes, or how many messages and consumers go with the stream and which other streams copy from it. Irreversible
operations keep type-to-confirm even after you disable the other prompts. See [Settings](/guide/settings).

## Copy as `nats` CLI

The **Config** tab has a **Copy as nats CLI** action that turns the current stream configuration into a
ready-to-paste `nats stream add` command. It runs without questions and creates the same stream, so it works in a script.
A setting that has no flag, such as the filter of a source, makes the command send the whole configuration as JSON. A `# NOTE`
line names what the command leaves to you.

## When messages do not stay

A yellow line under the tabs says why a stream keeps nothing although it looks healthy: it is full and refuses new messages
(Discard Policy New), or it has Interest retention and no consumers.
