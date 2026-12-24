/** The addresses of the application. Build every link here, so a page always carries its connection. */

export type StreamTab = 'messages' | 'config' | 'consumers' | 'relations' | 'publish'

const CONNECTION_ROOT = '/c'
const SETTINGS_ROOT = '/settings'

/** The page to choose a connection on; it goes on to the last one used. */
export const HOME_PATH = '/'

const segment = encodeURIComponent

function withQuery(path: string, query: Record<string, string | undefined>): string {
  const pairs = Object.entries(query).filter((pair): pair is [string, string] => pair[1] !== undefined && pair[1] !== '')
  return pairs.length === 0 ? path : `${path}?${pairs.map(([key, value]) => `${key}=${segment(value)}`).join('&')}`
}

/** The pages of one connection. */
export function connectionPaths(connectionId: string) {
  const root = `${CONNECTION_ROOT}/${segment(connectionId)}`
  // ".../new" creates a bucket, so a bucket of that name has the longer address.
  const bucket = (section: 'kv' | 'objects', name: string) =>
    name === 'new' ? `${root}/${section}/new/view` : `${root}/${section}/${segment(name)}`
  return {
    streams: `${root}/streams`,
    newStream: `${root}/streams/new`,
    stream: (name: string, tab: StreamTab = 'messages', query: { msg?: string; consumer?: string } = {}) =>
      withQuery(`${root}/streams/${segment(name)}/${tab}`, query),
    kvBuckets: `${root}/kv`,
    newKVBucket: `${root}/kv/new`,
    kvBucket: (name: string) => bucket('kv', name),
    editKVBucket: (name: string) => `${root}/kv/${segment(name)}/edit`,
    objectBuckets: `${root}/objects`,
    newObjectBucket: `${root}/objects/new`,
    objectBucket: (name: string) => bucket('objects', name),
    consumers: `${root}/consumers`,
    request: `${root}/request`,
    subscribe: `${root}/subscribe`,
    services: `${root}/services`,
    service: (name: string) => `${root}/services/${segment(name)}`,
  }
}

export type ConnectionPaths = ReturnType<typeof connectionPaths>

/** The settings hold what all connections share, so their pages belong to none. */
export const settingsPaths = {
  root: SETTINGS_ROOT,
  tab: (tab: string) => `${SETTINGS_ROOT}/${tab}`,
  connections: `${SETTINGS_ROOT}/connections`,
  newConnection: `${SETTINGS_ROOT}/connections/new`,
  connection: (id: string) => `${SETTINGS_ROOT}/connections/${segment(id)}/edit`,
  protoSources: `${SETTINGS_ROOT}/proto`,
  newProtoSource: `${SETTINGS_ROOT}/proto/new`,
  protoSource: (id: string) => `${SETTINGS_ROOT}/proto/${segment(id)}/edit`,
  mappings: (subject?: string) => withQuery(`${SETTINGS_ROOT}/mappings`, { subject }),
  templates: (editId?: string) => withQuery(`${SETTINGS_ROOT}/templates`, { edit: editId }),
}

const isUnder = (path: string, root: string) => path === root || path.startsWith(`${root}/`)

export function isSettingsPath(path: string): boolean {
  return isUnder(path, SETTINGS_ROOT)
}

/** Whether the page at `path` belongs to the section at `sectionPath`, such as a stream to the streams. */
export function isInSection(path: string, sectionPath: string): boolean {
  return isUnder(path, sectionPath)
}

/** The connection a path names, or null. */
export function connectionIdOf(path: string): string | null {
  const [, root, id] = path.split(/[?#]/)[0].split('/')
  if (`/${root}` !== CONNECTION_ROOT || !id) return null
  try {
    return decodeURIComponent(id)
  } catch {
    return id
  }
}

/** The same page of another connection, for a link that names a connection this natscope does not have. */
export function pathOnConnection(path: string, connectionId: string): string {
  const { streams } = connectionPaths(connectionId)
  const rest = path.split('/').slice(3).join('/')
  return connectionIdOf(path) === null || rest === '' ? streams : `${CONNECTION_ROOT}/${segment(connectionId)}/${rest}`
}
