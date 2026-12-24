import { describe, it, expect } from 'vitest'
import { parseImport, parseImportFile, templatesToJson } from './templateImportExport'

const template = { name: 'one', subject: 'orders.*', messageType: '', data: '{}' }
const importOf = (...templates: unknown[]) => parseImport(JSON.stringify({ version: 1, templates }))

describe('parseImport', () => {
  it('takes what the export writes', () => {
    const headers = { 'X-Env': ['prod'], 'X-Many': ['one', 'two'] }
    const written = templatesToJson([{ ...template, id: 't1', createdAt: 0, updatedAt: 0, headers, wildcards: ['eu'] }])
    expect(JSON.parse(written)).toMatchObject({ templates: [{ headers: { 'X-Env': 'prod', 'X-Many': ['one', 'two'] } }] })
    expect(parseImport(written)).toEqual({ ok: true, templates: [{ ...template, headers, wildcards: ['eu'] }] })
    expect(importOf(template)).toEqual({ ok: true, templates: [{ ...template, headers: undefined, wildcards: undefined }] })
  })

  it.each([
    [{ ...template, name: 'x'.repeat(300) }, 'templates[1].name has 300 characters, and 256 are the most.'],
    [{ ...template, name: ' ' }, 'templates[1].name is required.'],
    [{ ...template, subject: 'a b' }, 'templates[1].subject: A subject cannot contain spaces.'],
    [{ ...template, headers: { 'X Y': '1' } }, 'templates[1].headers["X Y"]: A header name has letters'],
    [{ ...template, headers: { X: 'a\nb' } }, 'templates[1].headers["X"] must be one line'],
    [{ ...template, headers: { X: ['ok', 'a\nb'] } }, 'templates[1].headers["X"] must be one line'],
    [{ ...template, headers: { X: [] } }, 'templates[1].headers["X"] must be a string or a list of strings.'],
    [{ ...template, wildcards: ['a', 1] }, 'templates[1].wildcards[1] must be a string.'],
    [{ ...template, data: undefined }, 'templates[1].data must be a string.'],
  ])('names the template and the field it refuses', (wrong, message) => {
    const result = importOf(template, wrong)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error).toContain(message)
  })

  it('refuses a file the server would not take, before it reads it', async () => {
    const file = new File([], 'big.json')
    Object.defineProperty(file, 'size', { value: 50 * 1024 * 1024 })
    expect(await parseImportFile(file)).toMatchObject({ ok: false, error: expect.stringContaining('50') as string })
  })
})
