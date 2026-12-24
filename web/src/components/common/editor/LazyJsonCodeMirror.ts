import { lazyPage } from '../lazyPage'

/** The heavy CodeMirror chunk, which the router loads ahead once the first page stands. */
export const LazyJsonCodeMirror = lazyPage(() => import('./JsonCodeMirror'))
