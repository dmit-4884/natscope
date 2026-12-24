---
title: Templates
description: Save a subject, message type, payload and headers as a reusable publish preset.
---

# Templates

A template is a saved publish draft: subject, message type, JSON body and headers in one preset. Use
them for the messages you send over and over while testing a service.

## Save a template

From the **Publish** tab of any stream, fill in the form and click **Save as template**. Give it a name
and it lands in the template list.

## Use a template

The **Publish** tab has a **Templates** dropdown showing how many you have. Pick one and it loads its
subject, payload and headers into the form. A toast offers **Undo** if you picked the wrong one. When the subject
is not mapped to the message type of the template, the form says how it sends the message instead and offers a mapping.

The dropdown also links to **Manage all in Settings →**.

## Manage templates

**Settings → Templates** lists them all with **Name**, **Subject**, **Message type**, **Headers** and
**Updated** columns.

- **New template** creates one from scratch
- Row actions: edit, duplicate, delete
- **Import** adds templates from JSON. When one of them is refused, the dialog names it and keeps your text
- **Export** and **Copy** take the rows you marked, or all of them when none is marked
- **Delete selected** names the marked rows on screen before it deletes them; **Clear all** wipes the list

If somebody changed the same field while you edited a template, Natscope says so before it saves yours.

Templates travel in a [workspace export](/guide/workspace) as their own section.
