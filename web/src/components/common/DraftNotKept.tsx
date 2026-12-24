import { Alert } from '@/components/ui'
import type { Draft } from '@/stores/drafts/draftStore'

/** Says that a reload loses the draft, for which the browser had no room, or that one already has. */
export function DraftNotKept({ savedIn }: { savedIn: Draft<unknown>['savedIn'] }) {
  if (savedIn === 'cut') {
    return (
      <Alert variant="warning" data-testid="draft-cut">
        A message written here was too large for the browser to keep, so only the rest of the draft is left.
      </Alert>
    )
  }
  if (savedIn !== 'nowhere') return null
  return (
    <Alert variant="warning" data-testid="draft-not-kept">
      The browser has no room to keep this message. It stays here until you reload or close the tab, so copy it if you need it
      later.
    </Alert>
  )
}
