import { afterEach, describe, expect, it, vi } from 'vitest'
import { Code, ConnectError, createClient } from '@connectrpc/connect'
import { describeFailure, getErrorMessage, isLinkError, isOutcomeUnknown } from '../errors'
import { SettingsService } from '../../gen/services/grpc/settings/v1/settings/settings_service_pb'
import { noAnswerOf } from './noAnswer'
import { transport } from './transport'

const settings = createClient(SettingsService, transport)

/** What a call ends with when `fetch` does this. */
async function failureOf(answer: () => Promise<Response>, timeoutMs?: number): Promise<unknown> {
  // The probe of the link speaks JSON; it finds natscope alive, so one case does not reach into the next.
  const isProbe = (init?: RequestInit) => (init?.headers as Record<string, string> | undefined)?.['Content-Type'] === 'application/json'
  vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => (isProbe(init) ? Promise.resolve(Response.json({})) : answer())))
  try {
    await settings.getSettings({}, { timeoutMs })
  } catch (error) {
    return error
  }
  throw new Error('the call went through')
}

const page = (status: number, body: string, type = 'text/html') => async () =>
  new Response(body, { status, headers: { 'content-type': type } })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a call without an answer of natscope', () => {
  it.each([
    ['nobody listens', () => Promise.reject(new TypeError('Failed to fetch')), 'Natscope does not answer. Check that it is running', true],
    ['a proxy found no natscope', page(502, '<html>'), /^HTTP 502 came instead of an answer of natscope, most likely from a proxy/, true],
    ['a proxy refuses for now', page(503, '<html>'), /^HTTP 503/, false],
    ['a proxy counts the requests', page(429, ''), /^Too many requests/, false],
    ['a proxy wants a sign-in', page(200, '<html>Sign in'), /sign-in page of a proxy/, false],
    ['the answer is empty', page(200, '', ''), /^An empty answer/, true],
    ['the answer breaks off', page(200, '', 'application/grpc-web+proto'), 'The answer of natscope broke off', true],
  ])('says so when %s', async (_name, answer, message, mayHaveRun) => {
    const error = await failureOf(answer)

    expect(getErrorMessage(error)).toMatch(message)
    expect(isLinkError(error)).toBe(true)
    expect(isOutcomeUnknown(error)).toBe(mayHaveRun)
  })

  it('says so when natscope keeps silent', async () => {
    const error = await failureOf(
      () => new Promise((_resolve, reject) => setTimeout(() => reject(new DOMException('aborted', 'AbortError')), 50)),
      10,
    )
    expect(getErrorMessage(error)).toBe('Natscope did not answer in time')
  })

  it('leaves an error of natscope alone', async () => {
    const trailersOnly = async () =>
      new Response(null, { headers: { 'content-type': 'application/grpc-web+proto', 'grpc-status': '5', 'grpc-message': 'stream not found' } })
    const error = await failureOf(trailersOnly)

    expect(noAnswerOf(error)).toBeNull()
    expect(getErrorMessage(error)).toBe('Stream not found')
    expect(isOutcomeUnknown(error)).toBe(false)
  })
})

describe('describeFailure', () => {
  it('does not call a write failed whose answer was lost', async () => {
    const lost = await failureOf(() => Promise.reject(new TypeError('Load failed')))
    expect(describeFailure('delete stream', lost)).toMatch(/^Natscope did not answer, so it is unknown whether the request to delete stream went through/)

    const silentNats = new ConnectError('nats operation timed out', Code.DeadlineExceeded, { 'grpc-status': '4' })
    expect(describeFailure('delete stream', silentNats)).toMatch(/^NATS did not answer, so it is unknown/)
  })

  it('names the reason of a refusal', () => {
    expect(describeFailure('delete stream', new ConnectError('stream is sealed', Code.FailedPrecondition))).toBe(
      'Failed to delete stream: Stream is sealed',
    )
  })
})
