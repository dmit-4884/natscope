import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { call } from './api'
import { test, expect } from './fixtures'

const SOURCES = 'natscope.proto.sources.v1.SourcesService'
const NAME = 'e2e-token'

const packet = (line: string) => (line.length + 4).toString(16).padStart(4, '0') + line
const SHA = 'a'.repeat(40)
/** The refs of a repository with one branch, the way git serves them over http. */
const REFS = `${packet('# service=git-upload-pack\n')}0000${packet(`${SHA} HEAD\0symref=HEAD:refs/heads/main\n`)}${packet(`${SHA} refs/heads/main\n`)}0000`

/** A git server that notes the credentials it is sent. */
async function gitServer() {
  const logins: string[] = []
  const server: Server = createServer((request, response) => {
    logins.push(Buffer.from((request.headers.authorization ?? '').replace('Basic ', ''), 'base64').toString())
    response.setHeader('Content-Type', 'application/x-git-upload-pack-advertisement').end(REFS)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { logins, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/shop.git`, close: () => server.close() }
}

async function deleteSource() {
  const { sources } = await call<{ sources?: { id: string; name: string }[] }>(SOURCES, 'ListSources', { pageSize: 500 })
  for (const { id, name } of sources ?? []) if (name === NAME) await call(SOURCES, 'DeleteSource', { id })
}

test('the token of a source stays with its server and can be removed', async ({ page, env }) => {
  void env
  const [old, other] = [await gitServer(), await gitServer()]
  await deleteSource()
  const { source } = await call<{ source: { id: string } }>(SOURCES, 'CreateSource', {
    name: NAME, sourceType: 'SOURCE_TYPE_GIT', repository: old.url, token: 'qa-secret',
  })
  const refs = () => call(SOURCES, 'ListRefs', { sourceId: source.id })
  await refs()
  expect(old.logins).toEqual(['oauth2:qa-secret'])

  await page.goto(`/settings/proto/${source.id}/edit`)
  await page.getByLabel('Repository URL *').fill(other.url)
  await expect(page.getByTestId('token-moved')).toBeVisible()
  await page.getByRole('button', { name: 'Save Changes' }).click()
  await expect(page).toHaveURL(/\/settings\/proto$/)
  await refs()
  expect(other.logins.length).toBeGreaterThan(1)
  expect(other.logins.filter(Boolean)).toEqual([])

  await call(SOURCES, 'UpdateSource', { id: source.id, token: 'second' })
  await page.goto(`/settings/proto/${source.id}/edit`)
  await page.getByRole('button', { name: 'Remove token' }).click()
  await page.getByRole('button', { name: 'Save Changes' }).click()
  await expect(page).toHaveURL(/\/settings\/proto$/)
  await refs()
  expect(other.logins.filter(Boolean)).toEqual([])

  await deleteSource()
  old.close()
  other.close()
})
