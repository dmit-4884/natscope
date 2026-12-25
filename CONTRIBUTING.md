# Contributing to Natscope

Open an issue for a bug or a feature request, or send a pull request.

## Prerequisites

- Go 1.27+
- Node.js 22+
- make

## Getting started

```bash
git clone https://github.com/dmit-4884/natscope.git
cd natscope
make deps     # Go modules, npm dependencies, codegen tools
make build    # frontend + backend; binary lands in ./build/bin/
```

For day-to-day development run the backend and the Vite dev server side by side:

```bash
make dev-backend    # backend on :4280 (stub UI)
make dev-frontend   # Vite dev server on :5173, proxies the API
```

## Before opening a PR

```bash
make lint        # golangci-lint
make test        # backend + frontend tests
make web-verify  # full frontend verification (typecheck, eslint, vitest, build)
```

CI also runs the browser tests:

```bash
cd web
npx playwright install chromium   # once
npm run test:e2e                  # all of them; add a file name or -g "title" for a part
```

They build natscope with its UI and start it with a NATS server on free ports and an empty workspace in a temporary
directory, so a natscope or NATS of yours stays untouched. The tests of the Buf registry need the internet and run apart from
the others: `npm run test:e2e:network`. When a test fails, `web/test-results/` holds its trace and the logs of both servers.

To test a natscope that runs already, name it: `NATSCOPE_BACKEND_URL=http://localhost:4280 npm run test:e2e`. It needs a
saved connection called `local`, and the tests write to it. With `E2E_WEB_PORT=5173` the pages come from the Vite dev server.

- Proto contracts live under `proto/services/` and `proto/types/`; after editing them run
  `make proto-generate`. Never edit `proto/gen/` or `web/src/gen/` by hand: `make proto-generate` writes both.
- The database schema lives in `internal/storages/migrations/`, the queries next to each storage in
  `queries.sql`. After editing either, run `make sqlc-generate` and commit the result. Never change a migration that
  has been released; add the next one.
- Commit messages follow Conventional Commits: `fix(scope): ...`, `feat(scope): ...`, `docs: ...`.
- Keep each PR to one concern.

## Reporting issues

Use the issue templates. Report security vulnerabilities the way [SECURITY.md](SECURITY.md) describes,
not in a public issue.
