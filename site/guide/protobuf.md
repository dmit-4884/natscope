---
title: Protobuf
description: Compile .proto sources from Git, the Buf Schema Registry, disk or an upload, and decode binary payloads by subject.
---

# Protobuf

Natscope decodes binary Protobuf payloads into JSON everywhere it shows a message: the message
browser, live tail, Key/Value values, request replies and the publish preview. Two pieces make that work.

1. A **proto source** gives Natscope your `.proto` files and compiles them into a schema.
2. A **subject mapping** binds a NATS subject pattern to a fully-qualified message type.

Payloads on subjects without a mapping still decode when one message type fits them better than any other. See
[Type detection](#type-detection).

## Add a proto source

Go to **Settings → Proto Files** and click **Add source**. Pick one of four kinds.

- **Git Repository**: Natscope clones the repository over HTTPS, with a token for private ones, and
  compiles the branch, tag or commit you pick. A token inside the URL moves to the secret vault.
  The token belongs to the server of the repository: when you point the source at another server, Natscope
  removes the saved token instead of sending it there. **Remove token** in the form drops it at any time.
- **Buf Schema Registry**: enter a module such as `buf.build/acme/payments`. Natscope loads the label or
  commit you pick, the default label first. Private modules need a BSR token.
- **Local Directory**: the full path of a directory on the machine running Natscope. Natscope can watch it for changes.
- **Upload**: drop `.proto` files, a folder, or a compiled descriptor set (`buf build -o set.binpb` or
  `protoc --descriptor_set_out --include_imports`). Natscope adds the source once the schema compiles. Uploading again
  stores a new version.

Natscope compiles `proto2`, `proto3` and editions 2023 and 2024. It takes the modules and their `excludes` from
`buf.yaml` or `buf.work.yaml`, resolves `buf.lock` dependencies from the buf module cache and ships the well-known types.
Without a buf config it finds the import roots on its own; **Import Roots** and **Exclude Prefixes** in the source settings
override that, and a path there that matches nothing shows up as a warning.
When it fails, the source card says so with the file, the line and the missing import, and the previous schema
keeps decoding. The card keeps the reason until the next build, and a build goes on when you leave the page.

### Versions

Git and BSR sources store a revision for every branch, tag, label or commit they compile. Switch the
active one on the source card. An upload stores each version you upload and makes the latest active. A
local directory keeps only its latest compile. Natscope keeps the 20 newest revisions of a source, plus
the active one and any revision a mapping pins.

Natscope refreshes a source that follows a branch or label every time it starts. When that fails, for example because the
token was revoked, the card tells why.

Mappings decode with the active revision unless you pin them. See [Pin a schema version](#pin-a-schema-version).

### Live reload

Edit a `.proto` in a watched local directory and every open page has the recompiled schema in a few seconds, the health
of the mappings included. Live tails re-decode with it without reconnecting. Changes of `buf.yaml`, `buf.work.yaml`
and `buf.lock` count too, and so does a directory that you delete and create again.

A directory can be too large to watch. On macOS every file in it takes a file descriptor, and Natscope uses up to half of
those the system allows it. On Linux every folder takes a watch, up to `fs.inotify.max_user_watches`. Past that limit the
card says **Not watching** with the reason, and the source decodes with the schema it has. Pick a smaller directory,
or turn the watcher off and press **Compile now** after a change. A directory that grows past the limit while it is watched
gets the same card; once it is small enough again, turn the watcher off and on.

## Map subjects to types

Go to **Settings → Mappings** and click **Add mapping**. The form asks for:

- **Source**: the proto source to take the type from.
- **Message type**: the fully-qualified type.
- **Subject pattern**: the NATS pattern that decodes with it, wildcards included. Key/Value values use
  the subject `$KV.<bucket>.<key>`, so `$KV.config.>` maps a whole bucket.
- **Framing**: what wraps the message on the wire. See [Framing](#framing).
- **Schema version**: the active schema, or a pinned revision.

### Which mapping decodes a subject

When several patterns match a subject, the most specific one decodes it: a plain token counts more than `*`, and `*` more
than `>`. Of patterns that are equally specific, such as `orders.*.eu` and `orders.new.*`, the one that sorts first wins.
Two sources can map the same pattern; then the mapping created first decodes and the table marks the other **Not used**.
The form tells you about both cases before you save, and the message viewer names the pattern next to the type.

### Import and export

**Export** and **Copy** write the mappings as JSON, without the sources they belong to. **Import** asks for a source and
shows what it would do with every mapping: add it, update the one with the same pattern and source, or leave it. It
skips a mapping with a broken pattern and warns about a type the source does not have. Mappings the file does not name
stay.

A pinned mapping keeps its version in the file by fingerprint. The pin works where the source has that version;
elsewhere the mapping follows the active schema, and the import says so. A [workspace export](/guide/workspace) carries
the schemas along.

### Framing

Some producers wrap the Protobuf message in a few extra bytes. Set the framing on the mapping and
Natscope strips it before decoding and adds it back when you publish.

| Framing | Bytes around the message |
|---------|--------------------------|
| **gRPC frame** | A compression flag and a 4-byte length. Natscope inflates gzip-compressed frames of up to 4 MiB unpacked. |
| **Confluent Schema Registry** | A magic byte, the 4-byte schema id and the message indexes. Set the schema id the producer uses. |
| **Varint length-delimited** | A varint length, as written by `writeDelimitedTo`. |
| **Custom prefix and suffix bytes** | Fixed bytes before and after the message, entered as hex. |

When a payload is a gRPC frame, a Confluent message or length-delimited and its mapping sets no framing, the message
viewer names the framing to set. A compressed gRPC message that takes more than 4 MiB unpacked stays as it came, and the
viewer says why.

### Pin a schema version

A pinned mapping keeps decoding with one revision after its source moves on, so messages written under
an older schema still read correctly. Pick the revision under **Schema version**. The mapping table marks
pinned rows. Publishing, requests, Key/Value saves and editor completion on a pinned subject use the same
revision. A local directory keeps a single revision, so its mappings cannot be pinned.

### Health checks

Each mapping reports its own health: a source that is off or deleted, a pinned revision that is gone, or a type the
schema no longer has. Point at the badge to read what to do about it. A message that does not decode shows the same
reason.

## Type detection

A binary payload on a subject without a mapping still decodes when exactly one message type of your
enabled sources decodes every byte and scores higher than every other type. The message viewer marks it
**Auto-detected**. Click **Save as mapping** to keep the type for that subject, with numeric and UUID
tokens turned into `*`.

For a payload that matches nothing on its own, open **Detect type** in the viewer. It ranks every
message type by how well the payload decodes as it, with a fit score and a decoded preview. Pick one and
click **Decode as this type**, or save it as a mapping under a pattern you choose.

Natscope looks for a message inside gRPC, Confluent and length-delimited framing as well, and saves the framing it found
with the mapping. When a payload is too large to try every type on it, the viewer says so; **Detect type** then ranks the
likeliest ones. Natscope remembers the detected type per subject and forgets it when a schema reloads. Turn detection off
under **Settings → Preferences → Messages → Detect message types**.

## Read a payload

The message viewer shows a decoded payload under **Decoded**, next to **Raw**, **Hex** and **Wire**.
**Wire** reads the bytes without a schema: field numbers, wire types and every plausible reading of
each value, with nested messages expanded.

One bad value does not hide the rest of the message. Notices above the payload say what is missing:

- **Fields not in the schema**: the payload carries field numbers the type does not declare. The
  producer probably uses a newer schema. Natscope lists them by field number and wire type.
- **Fields written with another type**: the schema declares the field, but its type does not fit the bytes, for example
  after `string id = 1` became `int64 id = 1`. The field shows as `null`.
- **Values outside the rules of their type**: a `Timestamp` holding milliseconds, a `Duration` with two signs, text that is
  not UTF-8. Natscope shows the plain fields of the value, such as `seconds` and `nanos`.
- **Types missing from the schemas**: a `google.protobuf.Any` holds a type none of your sources define. Its bytes show as
  base64 next to `@type`. So do those of an `Any` inside 32 others.
- **Decoded the first N bytes**: the payload breaks partway through. Natscope shows what decoded before
  the break and the error that stopped it.

A payload without a single field of the type, such as plain text on a Protobuf subject, stays undecoded with the reason.
An unset `google.protobuf.Value` is left out of the JSON, because `null` there is a value of its own.

## Edit JSON for a type

The publish and request editors know the type they encode to. They complete field names at any depth, inside nested messages, repeated fields and map values, and suggest enum values and
`true`/`false`. Suggestions keep the schema's field order and show each field's comment.

## Schema browser

**Settings → Proto Files → Schema browser** lists the messages, enums and services of every active
schema, grouped by package, with their comments. Open a type to see its fields, the types it uses, the
mappings that decode with it and an example JSON payload, which doubles as a starting point for
[publishing](/guide/publish). Types pulled in from imports stay hidden until you turn on **Imported types**.
The search looks through the names and comments of the types, their fields, enum values and methods, and shows the
one it found next to the type.

## Conflicts

When two enabled sources hold the same file path or the same type name,
**Settings → Proto Files** lists them under **Schema conflicts**. A **Clash** means the two definitions
differ; a **Duplicate** means they match, usually a shared file vendored twice. Comments, file options and the way a
descriptor set was built make no difference. Each mapping names its
source, so decoding stays correct either way, but type pickers list a clashing type twice.
