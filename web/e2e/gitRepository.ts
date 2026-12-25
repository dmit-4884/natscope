import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const packet = (line: string) => (line.length + 4).toString(16).padStart(4, '0') + line

// The settings of whoever runs the tests stay out of it, a commit hook or a signing key for one.
const ENV = {
  PATH: process.env.PATH,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'e2e',
  GIT_AUTHOR_EMAIL: 'e2e@example.com',
  GIT_COMMITTER_NAME: 'e2e',
  GIT_COMMITTER_EMAIL: 'e2e@example.com',
}

/** A Git repository with an empty branch main, served over http the way a Git host does it. */
export async function serveGitRepository() {
  const dir = mkdtempSync(join(tmpdir(), 'natscope-e2e-git-'))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, env: ENV, encoding: 'utf8' }).trim()
  git('init', '--quiet', '--initial-branch=main')

  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost')
    const advertise = pathname === '/shop.git/info/refs'
    if (!advertise && pathname !== '/shop.git/git-upload-pack') {
      response.writeHead(404).end()
      return
    }
    response.setHeader('Content-Type', `application/x-git-upload-pack-${advertise ? 'advertisement' : 'result'}`)
    if (advertise) response.write(`${packet('# service=git-upload-pack\n')}0000`)
    const pack = spawn('git', ['upload-pack', '--stateless-rpc', ...(advertise ? ['--advertise-refs'] : []), dir], { env: ENV })
    request.pipe(pack.stdin)
    pack.stdout.pipe(response)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/shop.git`,
    /** Commits the files, a tag on the commit if one is given, and returns its short revision. */
    commit(files: Record<string, string>, tag?: string): string {
      for (const [name, content] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, name)), { recursive: true })
        writeFileSync(join(dir, name), content)
      }
      git('add', '--all')
      git('commit', '--quiet', '--message', 'change')
      if (tag) git('tag', tag)
      return git('rev-parse', 'HEAD').slice(0, 7)
    },
    close() {
      server.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
