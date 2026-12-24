import { Code, ConnectError } from '@connectrpc/connect'

/**
 * Why a call got no answer of natscope:
 * - `unreachable`: nothing listens, or the network is cut;
 * - `cut`: the answer broke off;
 * - `timeout`: natscope kept silent;
 * - `proxy`: something else answered.
 */
export type NoAnswerKind = 'unreachable' | 'cut' | 'timeout' | 'proxy'

const MESSAGES: Record<Exclude<NoAnswerKind, 'proxy'>, string> = {
  unreachable: 'Natscope does not answer. Check that it is running',
  cut: 'The answer of natscope broke off',
  timeout: 'Natscope did not answer in time',
}

/** A call that failed without a word of natscope itself. */
export class NoAnswerError extends Error {
  constructor(
    readonly kind: NoAnswerKind,
    message = kind === 'proxy' ? 'Something else answered instead of natscope' : MESSAGES[kind],
    /** Whether natscope may have got the call and carried it out. */
    readonly mayHaveRun = true,
  ) {
    super(message)
    this.name = 'NoAnswerError'
  }
}

const GRPC_STATUS = 'grpc-status'

/** Whether natscope itself sent this error: only its answers carry a gRPC status. */
export function isAnswer(error: ConnectError): boolean {
  return error.metadata.has(GRPC_STATUS)
}

/** What is known about a call that natscope did not answer; null for an answer and for any other error. */
export function noAnswerOf(error: unknown): NoAnswerError | null {
  if (!(error instanceof ConnectError)) return null
  if (error.cause instanceof NoAnswerError) return error.cause
  // The deadline of the call itself; that of natscope comes as an answer.
  return error.code === Code.DeadlineExceeded && error.details.length === 0 && !isAnswer(error) ? new NoAnswerError('timeout') : null
}

const PROXY_REFUSALS: Record<number, string> = {
  401: 'Sign in again: reload the page',
  403: 'Access was refused before the request reached natscope',
  413: 'The request is too large for the proxy in front of natscope',
  429: 'Too many requests: the proxy in front of natscope holds them back. Try again in a minute',
}

const FIRST_SERVER_ERROR = 500
const SERVICE_UNAVAILABLE = 503

/** Reads an HTTP response that is not one of natscope. */
export async function notFromNatscope(response: Response): Promise<NoAnswerError> {
  const { status } = response
  if (response.ok) {
    const text = await response.text().catch(() => '')
    if (text === '') return new NoAnswerError('cut', 'An empty answer came instead of that of natscope')
    return new NoAnswerError('proxy', 'Another page answered instead of natscope, perhaps the sign-in page of a proxy. Reload the page', false)
  }
  const message = PROXY_REFUSALS[status] ?? `HTTP ${status} came instead of an answer of natscope, most likely from a proxy in front of it. Try again`
  return new NoAnswerError('proxy', message, status >= FIRST_SERVER_ERROR && status !== SERVICE_UNAVAILABLE)
}
