import { Code, ConnectError, type Interceptor } from '@connectrpc/connect'
import { createGrpcWebTransport } from '@connectrpc/connect-web'
import { SettingsService } from '../../gen/services/grpc/settings/v1/settings/settings_service_pb'
import { isAnswer, NoAnswerError, noAnswerOf, notFromNatscope } from './noAnswer'
import { NatscopeLink } from './natscopeLink'

export const BASE_URL = import.meta.env.VITE_GRPC_URL || window.location.origin

const GRPC_WEB = 'application/grpc-web'
const JSON_TYPE = 'application/json'
const PROBE_TIMEOUT_MS = 5_000

const isType = (response: Response, type: string) => response.headers.get('content-type')?.startsWith(type) ?? false

/** The cheapest call there is, past the transport, as its failure must not start another probe. */
export const natscopeLink = new NatscopeLink(async () => {
  try {
    const response = await fetch(`${BASE_URL}/${SettingsService.typeName}/${SettingsService.method.getSettings.name}`, {
      method: 'POST',
      headers: { 'Content-Type': JSON_TYPE },
      body: '{}',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    // An error of natscope is an answer too.
    return isType(response, JSON_TYPE) ? null : await notFromNatscope(response)
  } catch (error) {
    return new NoAnswerError(error instanceof DOMException && error.name === 'TimeoutError' ? 'timeout' : 'unreachable')
  }
})

/** The calls natscope began to answer. */
const answering = new WeakSet<AbortSignal>()

/** `fetch` that lets only answers of natscope through. */
const natscopeFetch: typeof fetch = async (input, init) => {
  // The browser does not tell a refused connection from one that broke, but with no way out nothing can have arrived.
  const mayArrive = navigator.onLine && natscopeLink.getFailure() === null
  let response: Response
  try {
    response = await fetch(input, init)
  } catch (error) {
    throw init?.signal?.aborted ? error : new NoAnswerError('unreachable', undefined, mayArrive)
  }
  if (!response.ok || !isType(response, GRPC_WEB)) throw await notFromNatscope(response)
  if (init?.signal) answering.add(init.signal)
  return response
}

/** Turns what the browser and the transport say about a call without an answer into a `NoAnswerError`. */
function explain(error: unknown, signal: AbortSignal): unknown {
  if (signal.aborted) {
    if (noAnswerOf(signal.reason)) natscopeLink.noAnswer()
    return error
  }
  if (error instanceof ConnectError && isAnswer(error)) return error
  const cause = error instanceof ConnectError && error.cause instanceof NoAnswerError ? error.cause : error
  if (!(cause instanceof NoAnswerError) && !answering.has(signal)) return error
  natscopeLink.noAnswer()
  const reason = cause instanceof NoAnswerError ? cause : new NoAnswerError('cut')
  return new ConnectError(reason.message, Code.Unavailable, undefined, undefined, reason)
}

async function* explained<T>(messages: AsyncIterable<T>, signal: AbortSignal): AsyncIterable<T> {
  try {
    yield* messages
  } catch (error) {
    throw explain(error, signal)
  }
}

const explainNoAnswer: Interceptor = (next) => async (request) => {
  try {
    const response = await next(request)
    return response.stream ? { ...response, message: explained(response.message, request.signal) } : response
  } catch (error) {
    throw explain(error, request.signal)
  }
}

export const transport = createGrpcWebTransport({
  baseUrl: BASE_URL,
  fetch: natscopeFetch,
  interceptors: [explainNoAnswer],
})
