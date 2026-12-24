import { toLocalInput } from './localTime'

/** Lets the browser save what an address answers with. */
export function downloadFrom(url: string, filename: string): void {
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
}

export function downloadBlob(content: BlobPart, filename: string, type = 'application/json'): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  downloadFrom(url, filename)
  URL.revokeObjectURL(url)
}

/** A file name with the date on the clock of this computer, such as `consumers-2026-12-24.csv`; `withTime` adds the minute. */
export function datedFileName(name: string, extension: string, { at = new Date(), withTime = false }: { at?: Date | number; withTime?: boolean } = {}): string {
  return `${name}-${toLocalInput(at).slice(0, withTime ? 16 : 10).replace(':', '-')}.${extension}`
}
