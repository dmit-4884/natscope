import type { SectionLayout, SidebarChange } from '@/api/connections'

const without = (names: string[], name: string) => names.filter((n) => n !== name)

function moved(names: string[], name: string, after: string | undefined): string[] {
  const rest = without(names, name)
  const at = after === undefined ? 0 : rest.indexOf(after) + 1
  if (rest.length === names.length || (after !== undefined && at === 0)) return names
  return [...rest.slice(0, at), name, ...rest.slice(at)]
}

/** What the server makes of a change, for the list to show it at once. */
export function applySidebarChange(layout: SectionLayout, change: SidebarChange): SectionLayout {
  const { pinned, order } = layout
  if ('pin' in change) {
    return { pinned: pinned.includes(change.pin) ? pinned : [...pinned, change.pin], order: without(order, change.pin) }
  }
  if ('unpin' in change) return { pinned: without(pinned, change.unpin), order }
  if ('move' in change) {
    const { name, after, shown } = change.move
    if (pinned.includes(name)) return { pinned: moved(pinned, name, after), order }
    return { pinned, order: moved([...new Set([...order, ...shown.filter((n) => !pinned.includes(n))])], name, after) }
  }
  return { pinned, order: [] }
}
