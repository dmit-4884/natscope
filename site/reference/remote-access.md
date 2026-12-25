---
title: Remote access
description: Natscope listens on loopback. Exposing it needs ALLOW_REMOTE and basic auth.
---

# Remote access

Natscope binds `127.0.0.1:4280` by default and refuses to start on a wider bind unless you opt in.

The API has no authentication of its own. Stored credentials are never returned over it, but anyone who
can reach the listener can act through your saved connections: read and publish messages, delete
streams, purge buckets.

## Enable it

Two things are required, and a third is strongly recommended.

```bash
GRPC_WEB_ADDRESS=0.0.0.0:4280 ALLOW_REMOTE=true \
WEB_AUTH__USERNAME=admin WEB_AUTH__PASSWORD=change-me natscope
```

- `GRPC_WEB_ADDRESS`: the wider bind
- `ALLOW_REMOTE=true`: permits it. Without this the server exits at startup.
- `WEB_AUTH__USERNAME` and `WEB_AUTH__PASSWORD`: HTTP basic auth over the whole listener, UI and API
  alike. Browsers show their native credentials prompt; API clients send an `Authorization` header.

Both basic-auth values must be non-empty. Whitespace does not count.

## The insecure override

`ALLOW_INSECURE=true` lets the server start on a non-loopback bind with no basic auth. It logs a
prominent warning and leaves the API open to anyone who can route to it.

The optional internal HTTP server (health, metrics, pprof) needs both `ALLOW_REMOTE=true` and
`ALLOW_INSECURE=true` for a non-loopback bind, and pprof stays off there.

## In Docker

The container binds all its interfaces, because `-p` reaches no other bind, and the image sets `ALLOW_REMOTE=true` for that.
The rest is up to the run command. For this machine alone, publish on `127.0.0.1` and accept a listener without a login:

```bash
docker run -d -p 127.0.0.1:4280:4280 -e ALLOW_INSECURE=true \
  -v natscope-data:/data ghcr.io/dmit-4884/natscope:latest
```

For a network, set a login instead:

```bash
docker run -d -p 4280:4280 -e WEB_AUTH__USERNAME=admin -e WEB_AUTH__PASSWORD=change-me \
  -v natscope-data:/data ghcr.io/dmit-4884/natscope:latest
```

With neither, the container stops at the start, and `docker logs` shows what to add.

## Host names

Every request's `Host` header is checked against DNS rebinding. `localhost` and IP addresses always work.
To reach Natscope through a host name, such as a reverse proxy's public name, list it in `allowedHosts`
(`ALLOWED_HOSTS=natscope.example.com`). With basic auth on and the list empty, Natscope accepts any host name, on
loopback as well. It answers a name it does not know with 421 and the setting to change.
The internal HTTP server checks the header the same way while it listens on loopback.

Browsers refuse to show Natscope inside a frame of another site, and its pages load scripts from Natscope
alone.

## There is no TLS

The listener speaks cleartext h2c. Basic-auth credentials and API responses, message payloads included, travel
unencrypted.

Put any remote exposure behind a TLS-terminating reverse proxy: nginx, Caddy or Traefik. Terminate TLS
there and forward to Natscope on loopback, with `WEB_AUTH__USERNAME` and `WEB_AUTH__PASSWORD` set.

Over plain HTTP and a host name, browsers withhold the clipboard API. Natscope copies another way there, and if the browser
refuses that too, a message says so. HTTPS brings the API back.

## A safer shape

For one person on one machine, skip all of this and use an SSH tunnel:

```bash
ssh -L 4280:127.0.0.1:4280 user@host
```

Natscope stays on loopback on the remote host, and you reach it at <http://127.0.0.1:4280> locally.
