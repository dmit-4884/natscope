import { describe, expect, it, vi } from 'vitest'
import { readTextFile } from './textFile'

const toasts = vi.hoisted(() => ({ error: vi.fn() }))
vi.mock('./toast', () => ({ toast: toasts }))

const file = (size: number, text: () => Promise<string>) => ({ name: 'key.nk', size, text }) as unknown as File

describe('readTextFile', () => {
  it('hands over the text of a key file', async () => {
    const onText = vi.fn()
    await readTextFile(file(4, async () => 'SUAM'), onText)
    expect(onText).toHaveBeenCalledWith('SUAM')
  })

  it('does not read a file that is no key, and says so', async () => {
    const text = vi.fn()
    await readTextFile(file(200 << 20, text), vi.fn())
    expect(text).not.toHaveBeenCalled()
    expect(toasts.error).toHaveBeenCalledWith(expect.stringMatching(/^key\.nk takes 200\.00 MB\. .* at most 256\.00 KB/))
  })

  it('says when the file cannot be read', async () => {
    await readTextFile(file(4, () => Promise.reject(new Error('NotReadableError'))), vi.fn())
    expect(toasts.error).toHaveBeenLastCalledWith(expect.stringMatching(/^Could not read key\.nk/))
  })
})
