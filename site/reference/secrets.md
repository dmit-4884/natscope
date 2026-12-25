---
title: Secrets
description: Credentials live in the OS keychain or an encrypted file vault, never in the database.
---

# Secrets

NATS credentials, TLS private keys and Git tokens never touch the SQLite database. They go to a separate
vault, which files them under the id of the connection or proto source they belong to.

Because of that split, a [workspace export](/guide/workspace) is safe to hand around: it carries the
connection metadata and leaves the secrets behind.

## Backends

Set `SECRETS__BACKEND` (or `secrets.backend` in the config file):

| Value | Behavior |
|-------|----------|
| `auto` | Default. The OS keychain, or the file vault when no keychain is usable. |
| `keyring` | OS keychain only. macOS Keychain, Windows Credential Manager, or Linux Secret Service over D-Bus. |
| `file` | AES-256-GCM encrypted file vault under the data directory. |

With `auto`, secrets stay in the vault that holds them. When they are in a keychain that is locked, Natscope
says so and stops instead of starting an empty file vault. A workspace without secrets starts with either.

Use `auto` on a desktop. Headless Linux boxes and containers have no keychain, so they
land on the file vault, which is why the published Docker image sets `SECRETS__BACKEND=file`.

## The file vault

The file backend writes two files into the data directory:

- `secrets.vault`: the encrypted secrets
- `vault.key`: the encryption key, generated on first use

Both are user-only. Whoever can read both can read your secrets, so a key sitting next to the vault it
opens is obfuscation, not encryption at rest.

For real at-rest protection, supply the key out of band:

```bash
SECRETS__FILE_KEY=<64 hex characters> natscope
```

The key is a 256-bit AES key written as 64 hex characters. With it set, Natscope writes no `vault.key` at all. Keep
the key somewhere the machine cannot read on its own: a password manager, a CI secret, an operator's
head.

## Lost secrets

Natscope does not start when `secrets.vault` is there and its key is not: it says which file to bring back. Put `vault.key` back or
set `SECRETS__FILE_KEY` to its text. When the key is lost for good, move `secrets.vault` away and enter the secrets again.

A connection whose secrets are missing from the vault is marked in **Settings → Connections**, and Natscope refuses
to connect with it until you enter them again. A proto source whose token is missing is marked in **Settings → Proto
Files**; it decodes with the schema it has, and Natscope leaves the repository alone until you enter the token again or
remove it. Natscope logs the names of such connections and proto sources when it starts. Restore the vault from a backup
to get them back, except those you entered again or removed. The rule on
[new servers](../guide/connections.md#stored-credentials-and-new-servers) holds for lost secrets too: a connection takes
another server once you enter them again or remove them.

## What counts as a secret

- Connection passwords and tokens
- NKey seeds
- Credentials files (JWT plus seed)
- TLS client keys
- Git tokens for proto sources

CA certificates and client certificates are public by design. They lie in `natscope.db` with the rest of the connection,
and the API returns them. A workspace export carries the CA certificate and leaves the client certificate out, which is of
no use without its key.

## What Natscope never does

- Store any of the above in `natscope.db`
- Write a secret value into the log
- Include a secret in a workspace export
