import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkObject, newUploadId, objectDownloadUrl, uploadObject, type ObjectUpload } from './objectTransfer'

/** The part of XMLHttpRequest an upload uses, answered by the test. */
class FakeRequest {
  static last: FakeRequest
  upload: { onprogress?: (event: { loaded: number }) => void } = {}
  onload?: () => void
  onerror?: () => void
  onabort?: () => void
  status = 0
  responseText = ''
  method = ''
  url = ''
  body: unknown
  constructor() {
    FakeRequest.last = this
  }
  open(method: string, url: string) {
    Object.assign(this, { method, url })
  }
  send(body: unknown) {
    this.body = body
  }
  abort() {
    this.onabort?.()
  }
  answer(status: number, message?: string) {
    Object.assign(this, { status, responseText: message === undefined ? '' : JSON.stringify({ message }) })
    this.onload?.()
  }
}

const address = { connectionId: 'conn-1', bucket: 'BIG', name: 'dump.bin' }
const queryOf = (url: string) => Object.fromEntries(new URL(url).searchParams)

function send(more: Partial<ObjectUpload> = {}, controller = new AbortController()) {
  const sent: number[] = []
  const file = new File(['content'], 'dump.bin')
  const outcome = uploadObject({ ...address, file, id: 'ID1', ...more }, (bytes) => sent.push(bytes), controller.signal)
  return { outcome, sent, file, request: FakeRequest.last }
}

describe('object transfer', () => {
  beforeEach(() => {
    vi.stubGlobal('XMLHttpRequest', FakeRequest)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('points a download at the object by connection, bucket and name', () => {
    const url = objectDownloadUrl({ ...address, name: 'reports/q3 é.bin' })

    expect(new URL(url).pathname).toBe('/api/objects')
    expect(queryOf(url)).toEqual({ connection: 'conn-1', bucket: 'BIG', name: 'reports/q3 é.bin' })
  })

  it('puts the file itself as the body, names the version and tells how much is sent', async () => {
    const { outcome, sent, file, request } = send({ description: 'nightly' })
    request.upload.onprogress?.({ loaded: 3 })
    request.upload.onprogress?.({ loaded: 90 })
    request.answer(204)

    await expect(outcome).resolves.toBe('stored')
    expect(sent).toEqual([3, file.size])
    expect(request).toMatchObject({ method: 'PUT', body: file })
    expect(queryOf(request.url)).toEqual({ connection: 'conn-1', bucket: 'BIG', name: 'dump.bin', id: 'ID1', description: 'nightly', create: 'true' })
  })

  it('says when the store holds another version, and replaces only the one it is told to', async () => {
    const refused = send()
    refused.request.answer(409, 'exists')
    await expect(refused.outcome).resolves.toBe('conflict')

    const { request } = send({ replaces: 'NUID1' })
    expect(queryOf(request.url)).toMatchObject({ replace: 'NUID1' })
    expect(queryOf(request.url)).not.toHaveProperty('create')
  })

  it('tells a broken connection from an answer of the server and from a cancel', async () => {
    const broken = send()
    broken.request.onerror?.()
    await expect(broken.outcome).resolves.toBe('unanswered')

    const controller = new AbortController()
    const canceled = send({}, controller)
    controller.abort()
    await expect(canceled.outcome).resolves.toBe('canceled')
  })

  it('fails with the message the server gave', async () => {
    const { outcome, request } = send()
    request.answer(412, 'connection is read-only')
    await expect(outcome).rejects.toThrow('connection is read-only')
  })

  it.each([
    [204, 'ready'],
    [404, 'gone'],
    [409, 'replaced'],
  ])('reads the answer %i to a check as %s', async (status, state) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(checkObject(address, 'NUID1')).resolves.toBe(state)
    expect(queryOf(fetchMock.mock.calls[0][0] as string)).toMatchObject({ name: 'dump.bin', check: 'NUID1' })
  })

  it('passes on why an object that is there cannot be read', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ message: 'the object is damaged' }, { status: 500 })))
    await expect(checkObject(address, 'NUID1')).rejects.toThrow('the object is damaged')
  })

  it('makes ids the server takes', () => {
    expect(newUploadId()).toMatch(/^[a-zA-Z0-9]{16,64}$/)
    expect(newUploadId()).not.toBe(newUploadId())
  })
})
