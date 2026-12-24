import { useRouteError } from 'react-router-dom'
import { ErrorPage } from './ErrorPage'

/** The last resort of the router: an error outside of the pages, such as in the header. */
export default function RouteErrorPage() {
  return (
    <div className="h-screen flex bg-surface-primary">
      <ErrorPage error={useRouteError()} />
    </div>
  )
}
