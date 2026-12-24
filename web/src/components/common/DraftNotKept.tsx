import { Alert } from '@/components/ui'

/** Says that a reload loses the draft, once the browser had no room for it. */
export function DraftNotKept({ kept }: { kept: boolean }) {
  if (kept) return null
  return (
    <Alert variant="warning" data-testid="draft-not-kept">
      The browser has no room to keep this message. It stays here until you reload or close the tab, so copy it if you need it
      later.
    </Alert>
  )
}
