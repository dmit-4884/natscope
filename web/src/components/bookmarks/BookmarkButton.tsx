import { StarIcon, StarSolidIcon } from '@/components/ui'
import { cn } from '@/utils/cn'

interface Props {
  isBookmarked: boolean
  onToggle: () => void
  className?: string
  tabIndex?: number
}

export function BookmarkButton({ isBookmarked, onToggle, className, tabIndex }: Props) {
  const label = isBookmarked ? 'Remove bookmark' : 'Add bookmark'
  const Icon = isBookmarked ? StarSolidIcon : StarIcon
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
      tabIndex={tabIndex}
      className={cn(
        'p-1 rounded transition-colors',
        isBookmarked ? 'text-yellow-500 hover:text-yellow-600' : 'text-content-muted hover:text-yellow-500',
        className,
      )}
      title={`${label} (B)`}
      aria-label={label}
      aria-pressed={isBookmarked}
    >
      <Icon className="w-4 h-4" />
    </button>
  )
}
