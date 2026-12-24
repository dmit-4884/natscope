import type { Page } from '@playwright/test'
import { createKVBucket, deleteKVBucket } from './api'
import { test, expect, publishUrl, PATTERN, STREAM } from './fixtures'

const BUCKET = 'E2E_NAMES'

/**
 * The fields a screen reader cannot name the way the page does: without a name, named by their example, or by words that
 * stand nowhere on the page. A field of a list has the number of its row behind the name.
 */
async function badlyNamed(page: Page, within?: string): Promise<string[]> {
  return page.evaluate((within) => {
    // A window hides the page; a menu that is open on it does not.
    const scope = document.querySelector(within ?? '[role="dialog"][aria-modal="true"]') ?? document.querySelector('main') ?? document.body
    const textOf = (node: Element | null) => {
      const copy = node?.cloneNode(true) as Element | undefined
      copy?.querySelectorAll('[aria-hidden="true"], input, select, textarea, button').forEach((child) => child.remove())
      return (copy?.textContent ?? '').replace(/\s+/g, ' ').trim()
    }
    const words = (text: string) => text.toLowerCase().replace(/[*\s]+/g, ' ').trim()
    /** A row says what it is and its number; the list around it has the visible name. */
    const isRowOfNamedList = (field: Element, name: string) => {
      const list = field.closest('fieldset, [role="group"]')
      const heading = list?.querySelector(':scope > legend') ?? document.getElementById(list?.getAttribute('aria-labelledby') ?? '')
      return / \d+$/.test(name) && textOf(heading) !== ''
    }
    const shown = words((scope as HTMLElement).innerText)
    const found: string[] = []
    const fields = scope.querySelectorAll<HTMLInputElement>(
      'input:not([type="hidden"], [type="file"]), select, textarea, [contenteditable="true"], button[role="combobox"], button[aria-haspopup="listbox"]',
    )
    for (const field of fields) {
      if (!field.checkVisibility()) continue
      const by = field.getAttribute('aria-labelledby')?.split(' ').map((id) => textOf(document.getElementById(id))).join(' ')
      const label = [...(field.labels ?? [])].map(textOf).join(' ')
      const own = field.getAttribute('aria-label') ?? ''
      const name = by || own || label
      const place = field.outerHTML.slice(0, 160)
      const isSearch = own !== '' && /^(search|find|filter)/i.test(own)
      if (!name) found.push(`no name: ${place}`)
      else if (/^(enabled|disabled|on|off|\d+)$/i.test(name)) found.push(`named by its value "${name}": ${place}`)
      else if (name === field.placeholder && !isSearch) found.push(`named by its example "${name}": ${place}`)
      else if (!isSearch && !shown.includes(words(name).replace(/ \d+$/, '')) && !isRowOfNamedList(field, name)) found.push(`"${name}" stands nowhere: ${place}`)
    }
    return found
  }, within)
}

/** The fields whose border is too pale to show where they are: 3:1 to what is around them is the least (WCAG 1.4.11). */
async function paleBorders(page: Page, within?: string): Promise<string[]> {
  return page.evaluate((within) => {
    // The focus has a border of its own.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    const scope = document.querySelector(within ?? '[role="dialog"][aria-modal="true"]') ?? document.querySelector('main') ?? document.body
    const rgba = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number)
    const light = (color: string) => {
      const [r, g, b] = rgba(color).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05)
    const behind = (element: Element | null): string => {
      for (let e = element; e; e = e.parentElement) {
        const color = getComputedStyle(e).backgroundColor
        if (rgba(color)[3] !== 0) return color
      }
      return 'rgb(255, 255, 255)'
    }
    const hasBorder = (e: Element) => parseFloat(getComputedStyle(e).borderBottomWidth) > 0 && parseFloat(getComputedStyle(e).borderLeftWidth) > 0
    const found: string[] = []
    for (const field of scope.querySelectorAll<HTMLInputElement>(
      'input:not([type="hidden"], [type="file"], [type="checkbox"], [type="radio"]), select, textarea, button[role="combobox"], button[aria-haspopup="listbox"]',
    )) {
      if (!field.checkVisibility() || field.disabled) continue
      // A field may leave the border to the box it shares with others.
      let box: Element | null = field
      for (let i = 0; i < 3 && box && !hasBorder(box); i++) box = box.parentElement
      if (!box || !hasBorder(box)) continue
      const ratio = contrast(getComputedStyle(box).borderBottomColor, behind(box.parentElement))
      if (ratio < 3) found.push(`${ratio.toFixed(2)}: ${field.outerHTML.slice(0, 160)}`)
    }
    return found
  }, within)
}

/** Opens every section and adds a row to every list, so that all fields are on the page. */
async function unfold(page: Page) {
  const address = page.url()
  const closed = page.locator('main button[aria-expanded="false"]:not([aria-haspopup], [role="combobox"])')
  for (let round = 0; round < 3; round++) {
    for (const section of await closed.all()) await section.click({ timeout: 1_000 }).catch(() => undefined)
  }
  for (const add of await page.locator('main, [role="dialog"]').last().getByRole('button', { name: /^(\+ )?Add( |$)(?!(source|.*mapping)\b)/i }).all()) {
    await add.click({ timeout: 1_000 }).catch(() => undefined)
  }
  expect(page.url(), 'the form is still open').toBe(address)
}

interface Form {
  path: string
  open?: (page: Page) => Promise<void>
  /** The part of the page the form is. */
  within?: string
}
const press = (name: string | RegExp) => (page: Page) => page.getByRole('button', { name }).first().click()

const FORMS: Record<string, Form> = {
  stream: { path: 'c/streams/new' },
  'stored stream': { path: `c/streams/${STREAM}/config`, open: press('Edit') },
  'KV bucket': { path: 'c/kv/new' },
  'KV key': { path: `c/kv/${BUCKET}`, open: press(/New Key/i) },
  'object bucket': { path: 'c/objects/new' },
  consumer: { path: `c/streams/${STREAM}/consumers`, open: press('Create New Consumer') },
  publish: {
    path: `c${publishUrl}`,
    open: async (page) => {
      await page.getByRole('combobox', { name: 'Subject Pattern' }).click()
      await page.getByRole('option', { name: PATTERN }).click()
    },
  },
  request: { path: 'c/request' },
  subscribe: { path: 'c/subscribe' },
  filters: { path: `c/streams/${STREAM}/messages`, open: press(/^Filters$/), within: '[role="dialog"]' },
  export: { path: `c/streams/${STREAM}/messages`, open: press(/^Export$/) },
  connection: { path: '/settings/connections/new' },
  'git source': { path: '/settings/proto/new' },
  'local source': { path: '/settings/proto/new', open: press(/^Local Directory/) },
  'upload source': { path: '/settings/proto/new', open: press(/^Upload/) },
  'BSR source': { path: '/settings/proto/new', open: press(/^Buf Schema/) },
  mapping: {
    path: '/settings/mappings',
    open: async (page) => {
      await press('Add mapping')(page)
      await page.getByLabel('Framing').selectOption('custom')
    },
  },
  'import of mappings': { path: '/settings/mappings', open: press('Import') },
  template: {
    path: '/settings/templates?create=1',
    open: async (page) => page.getByLabel('Subject pattern').fill('orders.*'),
  },
  'import of templates': { path: '/settings/templates', open: press('Import') },
  preferences: { path: '/settings/preferences' },
}

test.describe('every field has the name that stands next to it, and a border one can see', () => {
  test.beforeAll(({ _workerEnv }) => createKVBucket(_workerEnv.connectionId, BUCKET))
  test.afterAll(({ _workerEnv }) => deleteKVBucket(_workerEnv.connectionId, BUCKET))

  for (const [name, form] of Object.entries(FORMS)) {
    test(name, async ({ page, env }) => {
      await page.goto(form.path.startsWith('c/') ? env.at(form.path.slice(1)) : form.path)
      await form.open?.(page)
      await expect(page.locator('main, [role="dialog"]').last().locator('input, select, textarea, [role="combobox"]').filter({ visible: true }).first()).toBeVisible()
      await unfold(page)
      expect(await badlyNamed(page, form.within)).toEqual([])
      expect(await paleBorders(page, form.within)).toEqual([])
    })
  }
})
