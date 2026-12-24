import { bytesToHex } from '@/utils/hex'
import { decodeBase64ToBytes } from '@/utils/base64'
import { formatBytes } from '@/utils/formatters'

const LINE_CHARS = 80
const HEX_BYTES = 32

function isPrintable(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) return false
  }
  return true
}

/** Cuts a text without cutting a character that takes two units in half. */
export function clip(text: string, chars: number): string {
  if (text.length <= chars) return text
  const code = text.charCodeAt(chars - 1)
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? chars - 1 : chars)
}

/** One line about a value: its text, cut with an ellipsis, or the size of a binary one. `size` is that of the whole value. */
export function valueLine(base64: string, size?: number): string {
  const bytes = decodeBase64ToBytes(base64)
  const whole = size ?? bytes.length
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (isPrintable(text)) {
      const line = text.replace(/\s+/g, ' ')
      const shown = clip(line, LINE_CHARS)
      return shown.length < line.length || bytes.length < whole ? `${shown}…` : line
    }
  } catch {
    /* binary: its size says more */
  }
  return formatBytes(whole)
}

/** What a value that is no text begins with. */
export function binaryLine(bytes: Uint8Array): string {
  const hex = bytesToHex(bytes.subarray(0, HEX_BYTES)).replace(/(..)(?=.)/g, '$1 ')
  return `Binary, ${formatBytes(bytes.length)}: ${hex}${bytes.length > HEX_BYTES ? ' …' : ''}`
}
