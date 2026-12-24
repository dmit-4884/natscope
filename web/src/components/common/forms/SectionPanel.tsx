import { useState } from 'react'
import { ChevronDownIcon } from '@/components/ui'

export interface SectionPanelProps {
  label: string
  isOpen: boolean
  onToggle: () => void
  children: React.ReactNode
  badge?: React.ReactNode
}

/** A section of a form. Once opened it stays in the page: closed, it keeps what is typed in it, mistakes included. */
export function SectionPanel({ label, isOpen, onToggle, children, badge }: SectionPanelProps) {
  const [wasOpen, setWasOpen] = useState(isOpen)
  if (isOpen && !wasOpen) setWasOpen(true)

  return (
    <div className="border rounded-lg">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className="w-full px-4 py-3 flex items-center justify-between bg-surface-secondary hover:bg-surface-tertiary rounded-t-lg"
      >
        <div className="flex items-center gap-2">
          <span className="font-medium text-sm">{label}</span>
          {badge}
        </div>
        <ChevronDownIcon className={`w-5 h-5 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>
      {wasOpen && (
        <div hidden={!isOpen} className="p-4">
          {children}
        </div>
      )}
    </div>
  )
}
