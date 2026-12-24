---
title: Workspace
description: Export and import connections, proto sources, mappings, templates and settings as one JSON file.
---

# Workspace

A workspace export packs your Natscope configuration into a single JSON file: connections, proto
sources, subject mappings, templates and settings. Use it to back up your setup, move it to another
machine, or hand a working configuration to a teammate.

**Secrets never leave.** Passwords, tokens, NKey seeds, credentials files, TLS client certificates and
their keys stay behind. The import names the connections and sources that need them again.

## Export

Go to **Settings → Workspace → Export workspace**. Tick the sections you want, each showing its item
count, then click **Download workspace**. A file holds up to 64 MiB. Export fewer sections at a time when
yours needs more. The order and the pins of the sidebar are not part of the file.

The file holds the current schema of each uploaded source, and every older schema version a mapping is pinned
to. Pinned mappings keep decoding on the other machine.

## Import

1. Go to **Settings → Workspace → Import workspace**.
2. Click **Choose file…** and pick an exported JSON file.
3. Pick a **Strategy**. Both match entries by name, add the new ones and update the ones you have:
   - **Merge** keeps what the file lacks
   - **Replace** deletes what the file lacks
4. Read the preview. It lists the entries by name: new, updated, deleted, the same already, and left out
   with the reason. Clear the checkbox of a section to leave it out.
5. Click **Apply merge import** or **Apply replace import**.

An entry the import updates keeps its password, token and schema versions. Natscope deletes those secrets
when the file gives the connection another server or user, or points the source at another server, and the
preview warns you about it. Importing your own export changes nothing.

A mapping matches by its pattern and proto source. Natscope leaves a mapping out when its source is neither in
your workspace nor among the sections you import. The preview also warns about a local directory that is
missing on this machine, and about a pin to a schema version that nobody has.

A **replace** import that would delete data lists the names and asks you to type `REPLACE` first.

Natscope checks the file before it changes anything. When it cannot accept an entry, such as a
connection without a server, the preview names the entry and the reason. Correct the file or clear that section.

Natscope saves the sections together. If the disk fills up or the server stops halfway, your
workspace stays as it was. If somebody changes the workspace between your preview and your click, Natscope
imports nothing and shows a new preview.

## After an import

The result stays on the page, with each entry by name. Git and BSR sources load their version after the import.
When that fails, the result names the source and the reason: enter the token and refresh the source, or import
the file again.

If the answer of the server gets lost, the page says that the import may have gone through and compares the
file with your workspace again. Entries it still lists as new or updated were not imported.

Open **Settings → Connections** and enter the credentials the import asked for. Test each connection
before you rely on it. Private Git and BSR sources need their tokens too.
