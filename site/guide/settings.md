---
title: Settings
description: Connections, proto files, mappings, templates, preferences and workspace in one place.
---

# Settings

**Settings** in the header opens six tabs:

| Tab | What it holds |
|-----|---------------|
| **Connections** | Saved NATS connections. See [Connections](/guide/connections). |
| **Proto Files** | Proto sources, versions and the compiled message registry. See [Protobuf](/guide/protobuf). |
| **Mappings** | Subject pattern to message type bindings. See [Protobuf](/guide/protobuf). |
| **Templates** | Reusable publish presets. See [Templates](/guide/templates). |
| **Preferences** | Display, fetching and behavior options. Covered below. |
| **Workspace** | Export and import. See [Workspace](/guide/workspace). |

Preferences save to the backend per user, so they follow you across browsers on the same Natscope
instance. Your other tabs take a change over at once, and saving sends only the fields you changed.

Close the settings with the **×**, or pick your connection in the header, to return to the page you came from.

## Preferences

Five collapsible sections.

### Messages

- **Fetch method**: Direct or Consumer, for the message list and for Realtime. Direct needs no right to
  create consumers.
- **Default page size**: 25, 50, 100, 250 or 500
- **Default direction**: Backward or Forward
- **Preview payload cap (KB)**: how much of a large payload the list loads before you ask for the whole thing, `0` for
  all of it
- **Detect message types**: decode binary payloads on unmapped subjects as the Protobuf type that fits
  them best. See [Type detection](/guide/protobuf#type-detection).

### Live

- **Max display rate**: messages per second that the live views show, `0` for unlimited. See
  [Live tail](/guide/live-tail).

### Display

- **Density**: Comfortable or Compact rows for the messages of a stream and of Subscribe
- **Default view mode**: History or Realtime
- **Timestamp format**: Relative, Absolute or ISO 8601
- **JSON indent size**: 2 or 4 spaces
- **Auto-scroll live**: follow new messages in Realtime mode

### Publish

- **Publish timeout**: how long to wait for the JetStream ack, up to `5m`

### Behavior

**Confirmations** holds one toggle per destructive action:

- Confirm before deleting a consumer
- Confirm before deleting a message
- Confirm before deleting a KV key
- Confirm before deleting an object
- Confirm before purging a KV key, which removes the key along with its history

Each confirmation dialog also has a **Don't ask again** checkbox, and **Reset all confirmations** brings
every prompt back. Operations that cannot be undone keep type-to-confirm whatever you set here.

**Defaults** holds **Secure delete by default**, which applies secure erase when you delete a message.

## Keyboard shortcuts

| Shortcut | Action |
|----------|--------|
| `Cmd+K` / `Ctrl+K` | Open the command palette |
| `Cmd+Enter` / `Ctrl+Enter` | Publish the message, or send the request |
| `Cmd+S` / `Ctrl+S` | Format the JSON in an editor |
| `↑` / `↓` | Go to the message above or below in the list and in its details |
| `Enter` or `Space` | Open the message the focus is on |
| `B` | Bookmark the message the focus is on, or remove its bookmark |
| `Esc` | Close a dialog, a menu or the details of a link |

The command palette searches streams, KV buckets and object buckets by name. It leads to every page of the sidebar, such
as **Go to Consumers** or **Go to Services**, and to every settings page, and carries **Toggle Density** and **Disconnect**.
