import { createElement, lazy, useState, type ComponentType } from 'react'

/** Renews the parts that did not load. */
const failedParts = new Set<() => void>()

/** React keeps the failure of a lazy part for good; after this call, those that failed are loaded anew where they are shown. */
export function forgetFailedParts(): void {
  failedParts.forEach((renew) => renew())
  failedParts.clear()
}

export function lazyPage<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  let loaded: ComponentType<P> | undefined
  const preload = () =>
    load().then((module) => {
      loaded = module.default
      return module
    })
  const renew = () => {
    Lazy = lazyOnce()
  }
  const lazyOnce = (): ComponentType<P> =>
    lazy(() =>
      preload().catch((error: unknown) => {
        failedParts.add(renew)
        throw error
      }),
    ) as unknown as ComponentType<P>
  let Lazy = lazyOnce()

  function Page(props: P) {
    const [{ Component }] = useState(() => ({ Component: loaded ?? Lazy }))
    return createElement(Component, props)
  }

  return Object.assign(Page, { preload })
}
