import { formatBytes } from './formatters'
import { toast } from './toast'

/** Far more than a chain of certificates takes; a bigger pick is a mistake and would freeze the page. */
const MAX_BYTES = 256 * 1024

/** Lets the user pick a key, certificate or credentials file and hands over its text. */
export function pickTextFile(onText: (text: string) => void): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.onchange = () => {
    const file = input.files?.[0]
    if (file) void readTextFile(file, onText)
  }
  input.click()
}

export async function readTextFile(file: File, onText: (text: string) => void): Promise<void> {
  if (file.size > MAX_BYTES) {
    toast.error(`${file.name} takes ${formatBytes(file.size)}. A key, certificate or credentials file has at most ${formatBytes(MAX_BYTES)}: pick another one`)
    return
  }
  try {
    onText(await file.text())
  } catch {
    toast.error(`Could not read ${file.name}. Check that it still exists and that you may open it`)
  }
}
