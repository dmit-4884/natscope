export interface PayloadCheck {
  /** Why the payload cannot be sent. */
  error: string | null
  /** What happens to a payload that is not JSON. */
  note: { text: string; warning: boolean } | null
}

const OK: PayloadCheck = { error: null, note: null }

/**
 * Tells what a typed payload is. NATS carries any bytes, so JSON is a must only when a Protobuf message is built from it.
 * `syntaxError` is what the JSON parser said about the text, or null.
 */
export function checkPayload(text: string, syntaxError: string | null, encodedAs: string | undefined): PayloadCheck {
  const empty = !text.trim()
  if (encodedAs) {
    return { error: empty ? 'Enter the message as JSON; use {} for an empty message' : syntaxError, note: null }
  }
  if (text === '') return { error: null, note: { text: 'Empty payload: the message carries no body.', warning: false } }
  if (!syntaxError && !empty) return OK
  const meantAsJson = /^\s*[[{]/.test(text)
  return {
    error: null,
    note: {
      text: meantAsJson
        ? `Not valid JSON (${syntaxError}). It is sent as plain text, as typed.`
        : 'Not JSON: the payload is sent as plain text, as typed.',
      warning: meantAsJson,
    },
  }
}
