---
title: Connections
description: Save NATS connections with any auth method, TLS material and cluster failover.
---

# Connections

A connection is a saved NATS endpoint: one or more server URLs, an auth method, and optional TLS
material. Natscope keeps as many as you want and switches between them from the header dropdown.

The backend pools connections lazily. It opens a NATS connection on first use and reuses it.

## Add a connection

Click **New Connection** on the start screen, or go to **Settings → Connections → New connection**. Both open the
same form.

1. **Name** the connection and add an optional **Description**. Without a name it takes that of its first server.
   Under **Environment**, give it a **Label** such as `PROD` in one of five colors and switch on
   **Read-only** if Natscope must never change anything there (see below).
2. Add URLs under **Servers**. Use **Add server** for each extra node of the same cluster: Natscope
   connects to one of them and goes over to another when it stops. Give separate systems, such as dev and
   prod, a connection each. Supported schemes: `nats://`, `tls://`, `ws://`, `wss://`.
   A WebSocket behind a proxy can have a path, such as `wss://nats.example.com/ws`. When you paste an address with a
   password in it, write `,` `/` `?` `#` and `@` of the password as `%2C` `%2F` `%3F` `%23` and `%40`. An `@` in the path
   is `%40` too.
3. Choose an auth method:
   - **None**
   - **User/Pass**: username and password
   - **Token**
   - **NKey**: paste a seed or upload a `.nk` file
   - **Credentials**: paste or upload a `.creds` file (JWT + seed)
4. Optional: click **Add TLS configuration** for a **CA certificate (PEM)**, a **Client certificate**
   and **Client key** (mutual TLS), **Skip certificate verification** for self-signed dev certs, and
   **TLS handshake first** for NATS 2.10+ servers running `tls_handshake_first`.
5. Optional: set an **Inbox prefix** when your account may only receive replies on a private inbox,
   such as `_INBOX_alice` (the same as `--inbox-prefix` in the NATS CLI). Request / Reply and Services
   use it for their replies.
6. Optional: set a **JetStream domain** to manage JetStream in another domain than the server's own,
   such as the hub's streams from a leaf node (`--js-domain` in the NATS CLI), or a **JetStream API
   prefix** when another account exports its JetStream API to yours under a prefix such as
   `JS.orders.API` (`--js-api-prefix`). Set one or the other, not both.
7. Optional: raise the **Connect timeout** for a server behind a slow tunnel or VPN. It is 10 seconds unless you
   change it, and a minute at most.
8. Click **Test**. Natscope checks the connection step by step and shows what each step found:
   - **DNS**: the host name resolves
   - **TCP**: something listens on the port
   - **NATS protocol**: the server greets like a NATS server, not an HTTP, monitoring, route or leaf node
     port, and whether it waits for a TLS handshake first
   - **TLS**: the handshake, whether the certificate is trusted, matches the host name and when it expires,
     and whether the server wants a client certificate
   - **Authentication**: the credentials are accepted, or a warning when the server also lets clients in
     without credentials
   - **JetStream**: the account has JetStream, in the configured domain or API prefix, and the user may use it

   A failed step says what to do next, such as adding the CA certificate or turning on **TLS
   handshake first**. When Natscope runs in Docker and the server is on your machine, it suggests
   `host.docker.internal` instead of `localhost`. The later steps show as skipped. With several
   server URLs, Natscope tests each of them and lists the outcome per server. The test passes when one of
   them connects; otherwise the steps show the server that got furthest. Servers that answer but do not
   form one cluster get a warning. A test that runs out of time marks the steps it
   could not finish as skipped, not failed. A step that is only slow, such as a greeting that takes
   longer than three seconds through a tunnel, does not stop the test: when the connection itself goes
   through within the connect timeout, the slow step shows as a warning and the test passes.
   Editing a saved connection, **Test** uses what the form holds. A password, token or key you left blank is
   the stored one, which goes to the [saved servers only](#stored-credentials-and-new-servers).
9. Click **Create connection**. On the way from the start screen the button is **Connect**: Natscope tests the
   connection and opens it. When the test fails, **Save and open it anyway** keeps it all the same.

## Import from the nats CLI

If you already use the `nats` command-line tool, click **From nats CLI** in **Settings → Connections**.
Natscope lists the contexts in `~/.config/nats/context` (or `$XDG_CONFIG_HOME/nats/context`) on the
machine it runs on and marks the one the CLI currently uses. Pick the ones you want and click
**Import**. Each context becomes a connection with its servers, description, inbox prefix, JetStream
domain or API prefix, and its credentials: the `.creds` file, NKey seed, token or user and password,
plus the TLS certificates and keys. They go to the secret vault like any other credential.

Natscope running in Docker or on another host cannot see your contexts. Click **Upload context files**
and pick the `.json` files from that folder instead. With [remote access](/reference/remote-access) allowed,
extra host names in `ALLOWED_HOSTS`, web auth set, or a request that came through a reverse proxy,
Natscope never reads its own host's contexts, so other people using it cannot pick up that machine's
credentials: upload the files there too. The credential and certificate files they point at
stay on your machine, so add them to each connection after the import.

Contexts whose name is already taken are skipped, so an import never overwrites a connection. Settings
Natscope cannot carry over are listed under each context: `nsc` references, SOCKS proxies and the
Windows certificate store. A context with both a JetStream domain and an API prefix keeps the domain, as
the CLI does. A context whose name, JetStream domain, API prefix or inbox prefix the connection form
would refuse is listed with the reason but cannot be imported.

## The connection in the address

Every page of a connection carries it in its address, such as `/c/<connection id>/streams/ORDERS/messages`.
A reload, a link opened in a new tab and a bookmark stay on that connection, whatever your other tabs show.
You can work with dev in one tab and prod in the next. The title of the browser tab names the connection and
its label, and so do the dialogs that delete or change something.

`/` opens the connection you used last. **Disconnect** in the command palette (`Cmd+K`) takes you to the list
of connections instead.

A link from a colleague names a connection of their Natscope. Yours says that it does not have it; pick
one of your connections and the same page opens there. The same happens after somebody deletes a connection
you have open; messages you typed for it and did not send are listed there for you to copy.

The settings opened from a connection keep it in their address too, `/c/<connection id>/settings/...`, so **Close
settings** leads back to it from any tab.

The header shows the server you are connected to at the moment. When Natscope goes over to another node, it
says so and reads the page again.

## Manage saved connections

Each connection row carries its own actions:

- **Connect**: open it in this tab
- **Ping**: test it without switching
- **Duplicate**: copy it as a starting point for a similar endpoint
- **Edit**: a password, token or key you leave blank stays as it is, as long as the servers do
- **Delete**

**Import or export** leads to [Workspace](/guide/workspace), which moves connections between machines without their
credentials.

A connection without its password, token or key, as after an import, says so in its row.

Rows show a **Connected** chip when active, a node count for multi-URL connections, and TLS badges
(**TLS**, **mTLS**, **TLS skip-verify**).

## Stored credentials and new servers

Natscope sends a stored password, token, NKey seed, `.creds` file or TLS client key to the servers you saved it with
and to no other. When you change a server address or add one, the form names the secrets to enter again and keeps
**Save changes** off until you have. The API refuses such a change too, and nothing is saved then. A copy made with
**Duplicate** follows the same rule. You can also remove the credentials: choose **None** and click **Remove** at TLS.

Natscope asks for nothing when you rename the connection, change the order of its servers, remove one of them or write
the same server in another way, such as `nats.example.com` for `nats://nats.example.com:4222`. Going from `nats://` to
`tls://` on the same host and port is fine as well. The way back is not, since the password could travel unencrypted.

A NATS cluster tells its clients about its other nodes. Natscope signs in to those with the same credentials when it has
to go over to another node, as every NATS client does.

## Labels and read-only connections

A label shows next to the connection name in the header, in the connection lists, and as a colored
stripe across the top of the window, so a red `PROD` is hard to miss.

A **Read-only** connection lets you browse everything but change nothing. The server refuses every
write through it: publishing, requests, creating, editing, purging, sealing or deleting streams and
consumers, pausing or resetting consumers, deleting messages, and writing KV keys or objects. That
holds for AI agents over [MCP](/guide/mcp) too. The UI hides those actions, and pages that only write,
such as **Publish** and **Request / Reply**, explain why and link to the connection settings.

Reading still works the way it does elsewhere: browsing and searching messages may create short-lived
consumers without acks. Natscope deletes them after use; the server removes one on its own only when that
cleanup fails.

## Where credentials live

Passwords, tokens, NKey seeds, credentials files and TLS private keys go to the secret vault: your OS
keychain, or an AES-256-GCM file vault on hosts without one. The SQLite database stores the rest
of the connection and no secret. See [Secrets](/reference/secrets).

Workspace exports skip secrets. The import names the new connections that need their credentials, and keeps
the stored ones of a connection you already have. See [Workspace](/guide/workspace).
