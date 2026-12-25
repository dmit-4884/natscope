import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, openSync, rmSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { FullConfig } from '@playwright/test'
import { call, ConnectError, SVC } from './api'

const REPO = resolve(import.meta.dirname, '../..')

/**
 * Builds natscope with its UI and starts it beside a NATS server of its own, on free ports and with an empty workspace, so
 * the suite never meets the servers of whoever runs it. NATSCOPE_BACKEND_URL names a running natscope to test instead; it
 * needs a saved connection "local". Returns what stops the servers.
 */
export default async function globalSetup(config: FullConfig): Promise<(() => Promise<void>) | undefined> {
  if (process.env.NATSCOPE_BACKEND_URL) return undefined

  const dir = mkdtempSync(join(tmpdir(), 'natscope-e2e-'))
  const logs = config.projects[0].outputDir
  mkdirSync(logs, { recursive: true })
  const servers: ChildProcess[] = []
  const stop = async () => {
    for (const server of servers.reverse()) await end(server)
    rmSync(dir, { recursive: true, force: true })
  }
  const start = (name: string, args: string[], env: Record<string, string> = {}) => {
    const log = openSync(join(logs, `${name}.log`), 'w')
    const server = spawn(join(dir, name), args, {
      cwd: dir, // a .env of the project stays out of it
      env: { PATH: process.env.PATH ?? '', HOME: dir, TMPDIR: tmpdir(), ...env },
      stdio: ['ignore', log, log],
    })
    servers.push(server)
  }

  try {
    console.log('Building natscope and a NATS server for the tests')
    const run = (cwd: string, command: string, args: string[]) => execFileSync(command, args, { cwd, stdio: ['ignore', 'ignore', 'inherit'] })
    run(join(REPO, 'web'), 'npx', ['vite', 'build', '--logLevel', 'error'])
    run(REPO, 'go', ['build', '-o', join(dir, 'natscope'), './cmd/natscope'])
    run(REPO, 'go', ['build', '-o', join(dir, 'nats-server'), 'github.com/nats-io/nats-server/v2'])

    const [natsPort, port] = await freePorts(2)
    start('nats-server', ['-js', '-a', '127.0.0.1', '-p', String(natsPort), '-sd', join(dir, 'jetstream')])
    start('natscope', ['server', 'run'], {
      GRPC_WEB_ADDRESS: `127.0.0.1:${port}`,
      SECRETS__BACKEND: 'file',
      STORAGE__LOCAL__DATA_DIR: join(dir, 'data'),
      LIB_DIR: join(dir, 'lib'),
      VAR_DIR: join(dir, 'var'),
    })
    // The test processes start later and inherit this.
    process.env.NATSCOPE_BACKEND_URL = `http://localhost:${port}`
    await saveConnection(`nats://localhost:${natsPort}`)
  } catch (e) {
    await stop()
    throw new Error(`The servers for the tests did not start, their logs are in ${logs}`, { cause: e })
  }
  return stop
}

/** Saves the connection the tests use, as soon as natscope answers. */
async function saveConnection(url: string): Promise<void> {
  for (const deadline = Date.now() + 30_000; ; ) {
    try {
      await call(SVC.connections, 'CreateConnection', { name: 'local', urls: [url] })
      return
    } catch (e) {
      if (e instanceof ConnectError || Date.now() > deadline) throw e
      await new Promise((done) => setTimeout(done, 100))
    }
  }
}

/** Ports nobody listens on. All are held at once, so they differ. */
async function freePorts(count: number): Promise<number[]> {
  const holders = Array.from({ length: count }, () => createServer())
  await Promise.all(holders.map((holder) => new Promise<void>((done) => holder.listen(0, '127.0.0.1', done))))
  const ports = holders.map((holder) => (holder.address() as AddressInfo).port)
  await Promise.all(holders.map((holder) => new Promise((done) => holder.close(done))))
  return ports
}

async function end(server: ChildProcess): Promise<void> {
  if (server.exitCode !== null || server.signalCode !== null || server.pid === undefined) return
  const ended = new Promise((done) => server.once('exit', done))
  server.kill('SIGTERM')
  await ended
}
