import type { SectionLayout, SidebarChange } from '@/contexts/connection'

export interface ArrangedSection {
  pinned: string[]
  rest: string[]
}

export function arrangeSection(names: string[], layout: SectionLayout, query = ''): ArrangedSection {
  const available = new Set(names)
  const placed = new Set<string>()
  const take = (list: string[]) =>
    list.filter((name) => {
      if (!available.has(name) || placed.has(name)) return false
      placed.add(name)
      return true
    })

  const pinned = take(layout.pinned)
  const ordered = take(layout.order)
  const unordered = names.filter((name) => !placed.has(name)).sort((a, b) => a.localeCompare(b))

  const needle = query.trim().toLowerCase()
  const matches = (name: string) => !needle || name.toLowerCase().includes(needle)
  return { pinned: pinned.filter(matches), rest: [...ordered, ...unordered].filter(matches) }
}

export function dropIndex(from: number, over: number, after: boolean): number {
  const target = after ? over + 1 : over
  return from < target ? target - 1 : target
}

/** The change that moves an item of a group from one place to another. Names below both keep following by name, so they stay out. */
export function moveChange(names: string[], from: number, to: number): SidebarChange {
  const after = names[to > from ? to : to - 1]
  return { move: { name: names[from], after, shown: names.slice(0, Math.max(from, to) + 1) } }
}
