import { toLocalInput } from './localTime'

export function downloadBlob(content: BlobPart, filename: string, type = 'application/json'): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

/** A file name with the date on the clock of this computer, such as `consumers-2026-12-24.csv`; `withTime` adds the minute. */
export function datedFileName(name: string, extension: string, { at = new Date(), withTime = false }: { at?: Date | number; withTime?: boolean } = {}): string {
  return `${name}-${toLocalInput(at).slice(0, withTime ? 16 : 10).replace(':', '-')}.${extension}`
}
