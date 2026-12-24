import { useEffect, useRef, useState } from 'react'
import { Button, ChevronDownIcon, Dropdown } from '@/components/ui'
import { formatCount } from '@/utils/formatters'
import { FEED_LIMITS, type FeedLimit } from '@/contexts/live'
import { DisplayRateSelect } from '../messages/unified/DisplayRateSelect'

interface Props {
  liveLimit: FeedLimit
  onLiveLimitChange: (limit: FeedLimit) => void
  displayRate: number
  preferredRate: number
  onDisplayRateChange: (rate: number) => void
}

export function FeedOptions({ liveLimit, onLiveLimitChange, displayRate, preferredRate, onDisplayRateChange }: Props) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onMouseDown = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) setOpen(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={containerRef} className="relative">
      <Button
        size="sm"
        variant="secondary"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        iconRight={<ChevronDownIcon className="w-3.5 h-3.5" />}
      >
        {displayRate > 0 ? `Options · up to ${formatCount(displayRate)} msg/s` : 'Options'}
      </Button>
      {open && (
        <div
          role="group"
          aria-label="Feed options"
          className="absolute right-0 z-dropdown mt-1 w-72 max-w-[calc(100vw-2rem)] space-y-4 rounded-md border border-border bg-surface-primary p-3 shadow-lg"
        >
          <div>
            <p className="mb-1 text-xs font-medium text-content-primary">Messages to keep in the list</p>
            <Dropdown
              size="sm"
              label="Keep last"
              value={String(liveLimit)}
              onChange={(v) => onLiveLimitChange(Number(v) as FeedLimit)}
              options={FEED_LIMITS.map((l) => ({ value: String(l), label: `The last ${formatCount(l)}` }))}
            />
            <p className="mt-1 text-xs text-content-tertiary">Older messages leave the list. Core NATS cannot bring them back.</p>
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-content-primary">Show at most</p>
            <DisplayRateSelect value={displayRate} preferred={preferredRate} onChange={onDisplayRateChange} />
            <p className="mt-1 text-xs text-content-tertiary">
              Keeps a busy subject readable: messages over the limit are counted, and a line in the list marks their place. For this subscription only.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
