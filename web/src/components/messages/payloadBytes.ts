import { decodeBase64ToBytes } from '@/utils/base64'

const HEX_BYTES_PER_LINE = 16
/** The longest UTF-8 character has four bytes, so a cut leaves up to three of it. */
const LONGEST_CUT = 3

export const hexLineCount = (bytes: Uint8Array) => Math.ceil(bytes.length / HEX_BYTES_PER_LINE)

/** One line of a hex dump, as `xxd -g1` writes it, so that `xxd -r` reads a copied dump back. */
export function hexLine(bytes: Uint8Array, line: number): string {
  const start = line * HEX_BYTES_PER_LINE
  const chunk = Array.from(bytes.subarray(start, start + HEX_BYTES_PER_LINE))
  const hex = chunk.map((byte) => byte.toString(16).padStart(2, '0')).join(' ')
  const ascii = chunk.map((byte) => (byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : '.')).join('')
  return `${start.toString(16).padStart(8, '0')}: ${hex.padEnd(HEX_BYTES_PER_LINE * 3 - 1)}  ${ascii}`
}

export const hexDump = (bytes: Uint8Array) => Array.from({ length: hexLineCount(bytes) }, (_, line) => hexLine(bytes, line)).join('\n')

export function toBytes(base64: string): Uint8Array | null {
  try {
    return decodeBase64ToBytes(base64)
  } catch {
    return null
  }
}

/** The bytes as text, or null when they are none. The beginning of a longer payload may end inside a character. */
export function exactText(bytes: Uint8Array, isCut = false): string | null {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  for (let cut = 0; cut <= (isCut ? LONGEST_CUT : 0); cut++) {
    try {
      return decoder.decode(bytes.subarray(0, bytes.length - cut))
    } catch {
      /* no text, or not up to here */
    }
  }
  return null
}

/** Whether people wrote the text. Protobuf is often valid UTF-8 too, but with control characters between the values. */
export function isReadable(text: string): boolean {
  // eslint-disable-next-line no-control-regex
  return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)
}
