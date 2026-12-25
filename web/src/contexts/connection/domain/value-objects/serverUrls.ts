import { readServerAddress } from './serverAddress'

export interface ServerUrls {
  /** The servers to send, trimmed; a comma-separated entry gives several. */
  urls: string[]
  /** One message per entry of the form, undefined where the entry is right or empty. */
  errors: (string | undefined)[]
  valid: boolean
}

/** Reads the server fields of a connection form. */
export function parseServerUrls(entries: string[]): ServerUrls {
  const urls: string[] = []
  const errors = entries.map((entry) => {
    for (const part of entry.split(',')) {
      if (!part.trim()) continue
      const address = readServerAddress(part)
      if ('error' in address) return address.error
      urls.push(address.url)
    }
    return undefined
  })
  if (urls.length === 0 && errors.every((error) => !error)) errors[0] = 'Add at least one server URL'
  return { urls, errors, valid: errors.every((error) => !error) }
}
