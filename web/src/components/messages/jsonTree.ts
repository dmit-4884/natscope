import { ExactNumber, parseJson } from '@/utils/json'

/** Which nodes are open: every node up to `depth`, except the paths in `toggled`, which are the other way round. */
export interface Expansion {
  depth: number
  toggled: ReadonlySet<string>
}

/** One visible line of the tree. */
export interface TreeRow {
  path: string
  depth: number
  key: string | number | null
  value: unknown
  /** Number of children, or null for a leaf. */
  children: number | null
  isArray: boolean
  /** The value is a string that holds JSON, shown as the tree of that JSON. */
  isJsonString: boolean
  expanded: boolean
}

const childPath = (path: string, key: string | number): string => {
  const segment = String(key).replace(/~/g, '~0').replace(/\./g, '~1')
  return path ? `${path}.${segment}` : segment
}

function parseNested(value: string, cache: Map<string, object | null>): object | null {
  const cached = cache.get(value)
  if (cached !== undefined) return cached
  let nested: object | null = null
  const trimmed = value.trim()
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      const parsed = parseJson(trimmed)
      if (typeof parsed === 'object' && parsed !== null) nested = parsed
    } catch {
      /* a string that only looks like JSON */
    }
  }
  cache.set(value, nested)
  return nested
}

/** The object or array to open under a value, or null for a leaf. */
function containerOf(value: unknown, cache: Map<string, object | null>): object | null {
  if (typeof value === 'string') return parseNested(value, cache)
  if (typeof value !== 'object' || value === null || value instanceof ExactNumber) return null
  return value
}

/** The visible lines of `data`. The walk keeps its own stack, so neither depth nor length can overflow the call stack. */
export function treeRows(data: unknown, expansion: Expansion, cache: Map<string, object | null>): TreeRow[] {
  const rows: TreeRow[] = []
  const stack: Pick<TreeRow, 'path' | 'depth' | 'key' | 'value'>[] = [{ path: '', depth: 0, key: null, value: data }]
  for (let node = stack.pop(); node; node = stack.pop()) {
    const container = containerOf(node.value, cache)
    const isArray = Array.isArray(container)
    const keys = container && !isArray ? Object.keys(container) : null
    const count = isArray ? container.length : (keys?.length ?? null)
    const expanded = container !== null && node.depth <= expansion.depth !== expansion.toggled.has(node.path)
    rows.push({ ...node, children: count, isArray, isJsonString: container !== null && typeof node.value === 'string', expanded })
    if (!expanded || count === null) continue
    for (let i = count - 1; i >= 0; i--) {
      const key = keys ? keys[i] : i
      stack.push({
        path: childPath(node.path, key),
        depth: node.depth + 1,
        key,
        value: (container as Record<string | number, unknown>)[key],
      })
    }
  }
  return rows
}

export function leafText(value: unknown): string {
  return typeof value === 'string' ? `"${value}"` : String(value)
}

/** The rows whose key or shown value holds the term, ignoring case. */
export function matchingRows(rows: TreeRow[], term: string): number[] {
  if (!term) return []
  const needle = term.toLowerCase()
  const holds = (text: string) => text.toLowerCase().includes(needle)
  return rows.flatMap((row, index) =>
    (row.key !== null && holds(String(row.key))) || (row.children === null && holds(leafText(row.value))) ? [index] : [],
  )
}
