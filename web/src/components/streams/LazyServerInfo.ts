import { lazyPage } from '../common/lazyPage'

export const LazyServerInfo = lazyPage(() => import('./ServerInfo'))
