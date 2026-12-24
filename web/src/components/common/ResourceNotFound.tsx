import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { buttonClassName, EmptyState, WarningIcon } from '@/components/ui'

interface ResourceNotFoundProps {
  /** What it is in the middle of a sentence, such as "stream" or "KV bucket". */
  noun: string
  name: string
  /** This page has seen it, so it is not a wrong link. */
  deleted?: boolean
  back: { to: string; label: string }
  /** What else the user can do. */
  children?: ReactNode
}

/** Stands in for the page of a stream or a bucket the connection does not have. */
export function ResourceNotFound({ noun, name, deleted = false, back, children }: ResourceNotFoundProps) {
  const Noun = noun[0].toUpperCase() + noun.slice(1)
  return (
    <div className="flex flex-1 items-center justify-center bg-surface-primary">
      <h1 className="sr-only">{`${Noun}: ${name}`}</h1>
      <EmptyState
        size="lg"
        icon={<WarningIcon className="w-full h-full" />}
        title={deleted ? `This ${noun} was deleted` : `${Noun} "${name}" not found`}
        description={
          deleted
            ? `${Noun} "${name}" no longer exists on this connection.`
            : 'It may have been deleted, or it lives on a different connection.'
        }
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Link to={back.to} className={buttonClassName('primary')}>
              {back.label}
            </Link>
            {children}
          </div>
        }
      />
    </div>
  )
}
