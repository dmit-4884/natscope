import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '@/api/management'
import { uploadObject, type ObjectUpload, type UploadOutcome } from '@/api/objectTransfer'
import type { ObjectInfo } from '@/types/management'
import { toast } from '@/utils/toast'
import { createTestQueryClient } from '@/test/utils'
import { ObjectUploads } from './ObjectUploads'

vi.mock('@/utils/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock('@/api/management', () => ({ listObjects: vi.fn() }))
vi.mock('@/api/objectTransfer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/objectTransfer')>()),
  uploadObject: vi.fn(),
}))

const file = new File(['content'], 'net.bin')
const request = { connectionId: 'c1', bucket: 'files', file }
const version = (nuid: string): ObjectInfo => ({ name: 'net.bin', nuid, size: 7, chunks: 1, mod_time: 0, digest: '' })

/** What the store holds, one entry per look at it; the last one stays. */
function holds(...states: Array<ObjectInfo[] | Error>) {
  let look = 0
  vi.mocked(api.listObjects).mockImplementation(async () => {
    const state = states[Math.min(look++, states.length - 1)]
    if (state instanceof Error) throw state
    return state
  })
}

function ends(run: (upload: ObjectUpload, onSent: (bytes: number) => void, signal: AbortSignal) => Promise<UploadOutcome> | UploadOutcome) {
  vi.mocked(uploadObject).mockImplementation(async (upload, onSent, signal) => run(upload, onSent, signal))
}

describe('ObjectUploads', () => {
  let uploads: ObjectUploads
  const client = createTestQueryClient()
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    uploads = new ObjectUploads()
    uploads.subscribe(() => undefined)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const run = async (promise: Promise<boolean>) => {
    await vi.runAllTimersAsync()
    return promise
  }

  it('shows how far it is, and warns before the tab is closed meanwhile', async () => {
    holds([])
    let finish = (_: UploadOutcome) => {}
    ends((_, onSent) => {
      onSent(3)
      return new Promise((resolve) => (finish = resolve))
    })
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }

    expect(leave()).toBe(false)
    const done = uploads.start(client, request)
    await vi.runAllTimersAsync()
    expect(uploads.getState()).toMatchObject({ phase: 'running', sent: 3, isStoring: false })
    expect(leave()).toBe(true)
    await expect(uploads.start(client, request)).resolves.toBe(false)

    finish('stored')
    await expect(done).resolves.toBe(true)
    expect(uploads.getState()).toBeNull()
    expect(leave()).toBe(false)
  })

  it('cancels', async () => {
    holds([])
    ends((_, __, signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve('canceled'))))
    const done = uploads.start(client, request)
    await vi.runAllTimersAsync()
    uploads.cancel()
    await expect(done).resolves.toBe(false)
    expect(toast.info).toHaveBeenCalledWith('The upload of net.bin was canceled. Nothing was stored')
  })

  it('asks before it replaces, and again when another version came meanwhile', async () => {
    holds([version('seen')], [version('theirs')])
    ends(() => 'conflict')
    await run(uploads.start(client, request))
    expect(uploads.getState()).toMatchObject({ phase: 'question', current: { nuid: 'seen' }, isNews: false })
    expect(uploadObject).not.toHaveBeenCalled()

    await run(uploads.replace(client))
    expect(vi.mocked(uploadObject).mock.calls[0][0]).toMatchObject({ replaces: 'seen' })
    expect(uploads.getState()).toMatchObject({ phase: 'question', current: { nuid: 'theirs' }, isNews: true })
    uploads.cancel()
    expect(uploads.getState()).toBeNull()
  })

  it('says so elsewhere when nobody sees the question', async () => {
    const unseen = new ObjectUploads()
    holds([], [version('theirs')])
    ends(() => 'conflict')
    await run(unseen.start(client, request))
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('net.bin is not uploaded: files holds another version'))
  })

  const loseAnswer = (isSent: boolean) => {
    let id = ''
    ends((upload, onSent) => {
      id = upload.id
      if (isSent) onSent(file.size)
      return 'unanswered'
    })
    return () => id
  }

  it('finds the file it stored although the answer was lost, also a moment later', async () => {
    const id = loseAnswer(true)
    let look = 0
    vi.mocked(api.listObjects).mockImplementation(async () => [version(++look < 4 ? 'old' : id())])
    await run(uploads.start(client, request))
    await expect(run(uploads.replace(client))).resolves.toBe(true)
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('net.bin" uploaded. The connection broke after that'))
  })

  it('says that the version from before is there when the upload broke off', async () => {
    loseAnswer(false)
    holds([version('old')])
    await run(uploads.start(client, request))
    await run(uploads.replace(client))
    expect(toast.error).toHaveBeenCalledWith('The upload of net.bin stopped: the connection to Natscope broke. The store still has the version from before')
  })

  it('does not claim an outcome it cannot look up', async () => {
    loseAnswer(true)
    holds([], new Error('Natscope does not answer'))
    await run(uploads.start(client, request))
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('it is unknown whether net.bin was stored'))
  })

  it('uploads nothing when it cannot tell whether the object exists', async () => {
    holds(new Error('no responders'))
    await run(uploads.start(client, request))
    expect(uploadObject).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/net\.bin already\. no responders/))
    expect(uploads.getState()).toBeNull()
  })

  it('says when the object to replace was deleted meanwhile', async () => {
    holds([version('seen')], [])
    ends(() => 'conflict')
    await run(uploads.start(client, request))
    await run(uploads.replace(client))
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('net.bin was deleted in the meantime'))
  })
})
