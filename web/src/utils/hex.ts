export function bytesToHex(bytes: Uint8Array, separator = ''): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(separator)
}

/** 16 random bytes in hex. crypto.randomUUID is missing on a page opened over plain http by the name of the machine. */
export function randomHexId(): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(16)))
}

export function hexToBytes(text: string): Uint8Array | null {
  const hex = text.replace(/\s+/g, '').replace(/^0x/i, '')
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex)) return null
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}
