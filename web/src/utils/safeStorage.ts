/**
 * The storages of the browser without their exceptions. A browser that blocks site data throws on the mere mention of
 * `localStorage`, and a full storage throws on a write; neither may take the page down.
 */
export interface SafeStorage {
  get: (key: string) => string | null
  /** False when the browser did not keep the value. */
  set: (key: string, value: string) => boolean
  remove: (key: string) => void
  keys: () => string[]
}

function safe(storage: () => Storage): SafeStorage {
  const attempt = <T>(fallback: T, action: (storage: Storage) => T): T => {
    try {
      return action(storage())
    } catch {
      return fallback
    }
  }
  return {
    get: (key) => attempt(null, (s) => s.getItem(key)),
    set: (key, value) =>
      attempt(false, (s) => {
        s.setItem(key, value)
        return true
      }),
    remove: (key) => attempt(undefined, (s) => s.removeItem(key)),
    keys: () => attempt([], (s) => Array.from({ length: s.length }, (_, i) => s.key(i)).filter((key) => key !== null)),
  }
}

/** Shared by the tabs and kept after the browser closes. */
export const localStore = safe(() => window.localStorage)

/** Belongs to one tab and survives its reload. */
export const tabStore = safe(() => window.sessionStorage)

/** localStorage in the shape zustand's `persist` takes. */
export const persistStorage = {
  getItem: localStore.get,
  setItem: (key: string, value: string) => void localStore.set(key, value),
  removeItem: localStore.remove,
}
