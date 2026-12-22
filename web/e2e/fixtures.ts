import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test as base, type Download, type Locator } from '@playwright/test'
import { findConnectionByName, ensureStream, ensureProtoMapping } from './api'

// Worker setup: local connection, E2E stream (max_msg_size small on purpose
// for oversize tests), proto source from a temp dir (backend shares the FS).
export const CONNECTION_NAME = 'local'
export const STREAM = 'E2E_PUBLISH'
export const PATTERN = 'e2e.publish.*.*'
export const PLAIN_SUBJECT = 'e2e.plain'
export const PROTO_PATTERN = 'e2e.proto.*'
export const PROTO_MESSAGE_TYPE = 'e2e.E2EMessage'
export const MAX_MSG_SIZE = 1024

const PROTO_SOURCE_NAME = 'e2e-proto-local'
const PROTO_FILE_CONTENT = `syntax = "proto3";

package e2e;

message E2EMessage {
  string name = 1;
  int32 count = 2;
  repeated string tags = 3;
}
`

function writeProtoDir(): string {
  const dir = join(tmpdir(), 'natscope-e2e-proto')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'e2e.proto'), PROTO_FILE_CONTENT)
  return dir
}

interface Env {
  connectionId: string
  connectionUrl: string
  protoSourceId: string
}

// WorkerEnv is resolved once per worker so expensive backend setup
// (source compile etc.) doesn't repeat for every test.
interface WorkerEnv {
  connectionId: string
  connectionUrl: string
  protoSourceId: string
  connectionName: string
  connectionUrls: string[]
}

interface Clipboard {
  /** The text the page copied last. */
  text: () => Promise<string>
}

/** Clicks a switch the way a user does: the input itself is a hidden pixel. */
export async function flip(toggle: Locator): Promise<void> {
  await toggle.locator('xpath=..').click()
}

/** Returns the text of a downloaded file; a copy works with a browser on another machine too. */
export async function downloadedText(download: Download): Promise<string> {
  const path = base.info().outputPath(download.suggestedFilename())
  await download.saveAs(path)
  return readFileSync(path, 'utf-8')
}

export const test = base.extend<{ env: Env; clipboard: Clipboard }, { _workerEnv: WorkerEnv }>({
  // Worker-scoped: runs once per Playwright worker process.
  _workerEnv: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const conn = await findConnectionByName(CONNECTION_NAME)
      await ensureStream(conn.id, STREAM, [PATTERN, PLAIN_SUBJECT, PROTO_PATTERN], MAX_MSG_SIZE)
      const protoSourceId = await ensureProtoMapping(
        PROTO_SOURCE_NAME,
        writeProtoDir(),
        PROTO_PATTERN,
        PROTO_MESSAGE_TYPE,
      )
      await use({
        connectionId: conn.id,
        connectionUrl: conn.urls[0],
        protoSourceId,
        connectionName: conn.name,
        connectionUrls: conn.urls,
      })
    },
    { scope: 'worker' },
  ],

  // Test-scoped: seeds localStorage (requires a browser context) and
  // forwards the stable worker data to tests as the `env` fixture.
  env: async ({ context, _workerEnv }, use) => {
    // Boot the SPA as already-connected: the app reads the active
    // connection id + minimal info from localStorage on load.
    await context.addInitScript(
      ([id, name, urls]) => {
        localStorage.setItem('nats_active_connection_id', id as string)
        localStorage.setItem(
          'nats_active_connection_info',
          JSON.stringify({ id, name, urls }),
        )
      },
      [_workerEnv.connectionId, _workerEnv.connectionName, _workerEnv.connectionUrls] as const,
    )

    await use({
      connectionId: _workerEnv.connectionId,
      connectionUrl: _workerEnv.connectionUrl,
      protoSourceId: _workerEnv.protoSourceId,
    })
  },

  // Only Chromium lets a test read the clipboard, so this notes what the page writes to it.
  clipboard: async ({ context, page, browserName }, use) => {
    if (browserName === 'chromium') await context.grantPermissions(['clipboard-write'])
    await context.addInitScript(() => {
      const write = navigator.clipboard.writeText.bind(navigator.clipboard)
      navigator.clipboard.writeText = async (text) => {
        await write(text)
        document.documentElement.dataset.copied = text
      }
    })
    await use({ text: () => page.evaluate(() => document.documentElement.dataset.copied ?? '') })
  },
})

export { expect } from '@playwright/test'

/** Publish-tab URL for the e2e stream. */
export const publishUrl = `/streams/${STREAM}/publish`
