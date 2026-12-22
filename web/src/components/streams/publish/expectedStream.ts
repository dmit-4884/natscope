export const EXPECTED_STREAM_HEADER = 'Nats-Expected-Stream'

/** Adds the header that makes the server refuse the message when another stream takes its subject. A header the user set stays. */
export function withExpectedStream(headers: Record<string, string>, streamName: string): Record<string, string> {
  return { [EXPECTED_STREAM_HEADER]: streamName, ...headers }
}

/** The bytes the headers add to a message; max_msg_size of a stream covers them too. */
export function headerBytes(headers: Record<string, string>): number {
  const lines = Object.entries(headers).map(([key, value]) => `${key}: ${value}\r\n`)
  return new TextEncoder().encode(`NATS/1.0\r\n${lines.join('')}\r\n`).length
}
