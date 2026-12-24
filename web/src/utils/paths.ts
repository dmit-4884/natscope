/** The addresses of the application. Build every link here, so a page always carries its connection. */

export type StreamTab = 'messages' | 'config' | 'consumers' | 'relations' | 'publish'

const CONNECTION_ROOT = '/c'

/** The page to choose a connection on; it goes on to the last one used. */
export const HOME_PATH = '/'

/** The state of a link to `HOME_PATH` that wants the list of connections and not the last one. */
export const CHOOSE_CONNECTION = { choosing: true }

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
    bookmarks: (stream?: string) => withQuery(`${root}/bookmarks`, { stream }),
    service: (name: string) => `${root}/services/${segment(name)}`,
  }
}

export type ConnectionPaths = ReturnType<typeof connectionPaths>

/**
 * The settings hold what all connections share. Their address carries the connection they were opened from, so a link to
 * them opens in a new tab on the same one; null is for the start screen, which has none.
 */
export function settingsPaths(connectionId: string | null) {
  const root = `${connectionId === null ? '' : `${CONNECTION_ROOT}/${segment(connectionId)}`}/settings`
  return {
    root,
    tab: (tab: string) => `${root}/${tab}`,
    connections: `${root}/connections`,
    newConnection: `${root}/connections/new`,
    connection: (id: string) => `${root}/connections/${segment(id)}/edit`,
    protoSources: `${root}/proto`,
    newProtoSource: `${root}/proto/new`,
    protoSource: (id: string) => `${root}/proto/${segment(id)}/edit`,
    /** With a subject the form of a new mapping opens, filled in as far as it is known. */
    mappings: (subject?: string, type: { messageType?: string; sourceId?: string } = {}) =>
      withQuery(`${root}/mappings`, { subject, type: type.messageType, source: type.sourceId }),
    templates: (editId?: string) => withQuery(`${root}/templates`, { edit: editId }),
  }
}

/** Router state of the page of a new connection: opened from the start screen, it goes on to the connection. */
export const OPEN_WHEN_SAVED = { opens: true }

export type SettingsPaths = ReturnType<typeof settingsPaths>

const isUnder = (path: string, root: string) => path === root || path.startsWith(`${root}/`)

const SETTINGS_PATH = /^(?:\/c\/[^/]+)?\/settings(?:\/([^/]*)|$)/

export function isSettingsPath(path: string): boolean {
  return SETTINGS_PATH.test(path)
}

/** The tab of the settings a path opens; empty for any other path. */
export function settingsTabOf(path: string): string {
  return SETTINGS_PATH.exec(path)?.[1] ?? ''
}

/** The stream a route names. No stream has a slash in its name, but the router turns a "%2F" in one into a slash. */
export function streamNameOf(params: { streamName?: string }): string | undefined {
  return params.streamName?.replace(/\//g, '%2F')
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
