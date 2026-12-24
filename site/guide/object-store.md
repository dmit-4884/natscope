---
title: Object Store
description: Browse JetStream Object Store buckets, upload and download objects, seal a bucket.
---

# Object Store

**Object Store** in the sidebar lists the JetStream Object Store buckets on the connected server. Open
one to see its objects with their sizes and metadata.

## Create a bucket

Click the **+** next to **Object Store**, or **New object bucket** on the overview page. The **Create
New Object Store** form groups its config into **Basic Configuration**, **Limits**, **Storage
Options** (storage type, replicas, compression), **Placement** and **Metadata**. A bucket name takes unaccented letters,
digits, `-` and `_`. Click **Create Object Store**.

## Upload and download

- **Upload File** picks a file from disk and writes it into the bucket. It asks first when an object of that
  name exists: an object store keeps no older versions. Your file replaces the version the question names and no
  other, so one that somebody stores in the meantime makes Natscope ask again. The description and the headers of
  the object stay; a description you type before the upload replaces the old one.
- **Download** on any object writes it back to disk. Natscope first checks that the version on the page is still in the
  bucket with all its parts, and tells you when somebody deleted or replaced it.
- **Delete** removes an object.

An upload shows how much of the file it has sent, with **Cancel** next to it. It goes on while you look at other pages, one
file at a time per tab. Closing the tab ends it, so the browser asks before you do that. When you cancel, or the connection
breaks on the way, the bucket keeps what it had before. When only the answer gets lost, Natscope looks for the new version
in the bucket and tells you what it found.

Both directions stream, so an object of any size moves through natscope without being held in memory. A
text object of up to 100,000 bytes also shows a preview; a larger one shows only its details.

The address of the page holds the open object and the search, so Back returns to them.

## Seal a bucket

The bucket's overflow menu holds **Seal bucket…** and **Delete bucket…**. Sealing makes the bucket
read-only for good; sealed buckets carry a **Sealed** badge. Both actions ask for confirmation.
