---
title: Key/Value
description: Browse and watch JetStream KV buckets, find keys by a part of the name or a NATS pattern, restore deleted keys, give keys a TTL, and edit or clear buckets.
---

# Key/Value

**KV Stores** in the sidebar lists the JetStream Key/Value buckets on the connected server. Open one to
browse its keys and edit values.

Writes are revision-checked. Natscope sends the revision you loaded, so a stale edit gets rejected
instead of silently overwriting someone else's change.

## Create a bucket

Click the **+** next to **KV Stores**, or **New KV bucket** on the overview page. The form groups the
bucket config into **Basic Configuration**, **Limits**, **Storage Options** (storage type, replicas,
compression), **Placement**, **Mirror**, **Sources**, **Republish** and **Metadata**. You set the name, the storage
type, the placement, the mirror, the sources and republish once, when you create the bucket.

A bucket name takes unaccented letters, digits, `-` and `_`.

**Key TTL marker** under **Limits** lets single keys carry their own TTL (NATS 2.11+). It also sets how long a
marker stays after a key expires, so watchers see the expiry. Once on, it can't be turned off.

## Edit or clear a bucket

The **⋯** menu of an open bucket has:

- **Edit bucket…**: change the description, history, TTL, size limits, replicas, compression, key TTL
  marker and metadata. You review the changes before they apply, and only those are sent. When somebody changes
  the bucket while you edit it, Natscope saves nothing, shows the new values and keeps your changes. Storage type, mirror, sources, republish
  and placement stay as they are.
- **Clear bucket…**: remove every key and every revision in one purge and keep the bucket. Apps watching
  the bucket aren't told: no delete markers are left, so the values they cached stay until they reload.
- **Delete bucket…**: remove the bucket and its data.

Clearing and deleting ask you to type the bucket name.

## Find keys

The list shows the keys by name. The search box above it takes a part of a name or a NATS pattern, and Natscope looks
through all keys of the bucket:

- Text finds the keys with it anywhere in the name, ignoring case: `s.12` finds `s.1200` and `users.12`.
- A pattern has `*` or `>` as a whole part of the key, such as `orders.*` or `users.>`.

The list starts with 1,000 keys, and the line above it says how many match. **Load more keys** at its end doubles the
list, up to 100,000 keys.

Natscope reads up to a million keys of a bucket and spends up to 10 seconds on it. A note above the list says when other
keys may match too; NATS applies a pattern itself, so a pattern finds them.

**Show deleted keys** adds the keys that somebody deleted or purged and those that expired and left a marker. See
[Restore a deleted key](#restore-a-deleted-key).

The address of the page holds the open key, the search and **Show deleted keys**. Go Back or send the link to a colleague
to get the same view.

## Work with keys

Select a bucket, then a key. The editor gives you:

- **Save Value**: write a new revision (compare-and-set on the revision you loaded)
- **Reset**: discard your edits
- **History**: open the revision history
- **Delete**: remove the key and keep its history in the bucket
- **Purge**: remove the key for good, with its current value and all older revisions

**Purge** and **Delete** show the value they remove and remove nothing else: when somebody changes the key in the
meantime, Natscope shows you the new value and asks again.

A bucket with a **History** of 1 keeps one revision per key. The marker of a delete takes the place of the value there, so
you cannot restore it.

Natscope saves the text as you see it, byte for byte. A value with Windows line breaks keeps them, and the lines you add
get the same ones. A value that is not UTF-8 text opens as a hex view and stays read-only.

When the answer to a save gets lost, Natscope reads the key and tells you whether it holds your value.

A key name takes unaccented letters, digits and `-/_=`, with single dots between its parts. The server stores a key of any
name, but NATS clients refuse the others. A key that another program stored under such a name opens read-only; you can
delete and purge it.

**New key** or **Create New Key** adds one. In create mode the save button reads **Create Key**.

On a bucket with a key TTL marker, the new key form also takes a **TTL** such as `30s`, `5m` or `1h`.
NATS removes the key once it expires, and its header shows the TTL and when it expires. A TTL can only be set
when a key is created. In a bucket that keeps more than one revision per key, NATS raises a TTL shorter than
the key TTL marker to the marker; the form warns you when that happens. With a history of 1 the TTL holds as
you typed it.

## Restore a deleted key

Turn on **Show deleted keys** and open the key, or stay on the page after you delete one. You see the revisions the bucket
still has. **Restore** next to a revision writes its bytes back as a new revision. The restored key has no TTL.

A purged key has nothing to restore. The same goes for a key that expired.

## Watch changes

Turn on **Live updates** above the key list to watch the bucket. Natscope then:

- adds keys to the list and drops them as somebody writes, deletes or purges them;
- reloads the open key when it changes;
- lists the latest changes under **Changes**, newest first, with the operation, revision, time and the
  start of the value. Pick one to open the key.

The watch follows the search box, and it reports changes made after you turned it on.
If you're editing a value and someone else changes the key, the editor says so. Saving then fails the revision
check instead of overwriting their change.

On a bucket with a key TTL marker, a key that expires shows up under **Changes** as a `purge`: NATS writes a marker with
the reason `MaxAge`, and the watch reports the marker.

**Changes** does not list:

- changes made while the tab is in the background, or while Natscope or NATS is down. When the watch is back, Natscope reads the
  keys and the open value again and marks the pause in the list;
- keys that expire in a bucket without a key TTL marker, and a cleared bucket. NATS tells no watcher about those. The key
  list follows them within about 5 seconds.

## Protobuf values

A value decodes when a [subject mapping](/guide/protobuf) matches `$KV.<bucket>.<key>`, for example
`$KV.config.>` for a whole bucket, or when [type detection](/guide/protobuf#type-detection) recognizes it.
A bar above the editor names the type, and the editor holds the value as JSON.
**Save Value** encodes the JSON back to Protobuf, with the mapping's framing. **Raw bytes** shows the
stored bytes field by field instead. A value that decodes in part is read-only, because saving would lose the rest of it.

A detected type carries an **Auto-detected** badge. **Save as mapping** maps the whole bucket to it.
When you create a key that a mapping covers, the form says which type the JSON becomes.

## Revision history

**History** lists every revision of a key with its operation badge: **put**, **delete** or **purge**.
Walk back through them to see what a value looked like and when it changed. Protobuf revisions show as
decoded JSON, and binary ones as the first bytes in hex.

## Confirmations

Natscope asks before it deletes a key and before it purges one. Both prompts have their own toggle under
**Settings → Preferences → Behavior**.
