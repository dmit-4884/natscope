import type { ReactNode } from 'react'

interface KeyHeaderProps {
  name: string
  /** What is known about the key. */
  children?: ReactNode
  actions?: ReactNode
}

export function KeyHeader({ name, children, actions }: KeyHeaderProps) {
  return (
    <div className="p-4 border-b bg-surface-secondary">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="break-all font-semibold text-content-primary">{name}</h2>
          <div className="text-sm text-content-tertiary mt-1">{children}</div>
        </div>
        {actions && <div className="flex gap-2">{actions}</div>}
      </div>
    </div>
  )
}
