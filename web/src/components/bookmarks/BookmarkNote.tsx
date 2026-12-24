import { useState, type KeyboardEvent } from 'react'
import { useSetBookmarkNote, type Bookmark } from '@/contexts/bookmarks'
import { Button, Input, PencilIcon } from '@/components/ui'

/** The most the server keeps. */
const MAX_NOTE = 2000

/** The note of a bookmark, changed in place. */
export function BookmarkNote({ connectionId, bookmark }: { connectionId: string; bookmark: Bookmark }) {
  const [draft, setDraft] = useState<string | null>(null)
  const { mutate: save, isPending } = useSetBookmarkNote(connectionId)

  const submit = () => {
    if (draft === null || isPending) return
    if (draft.trim() === bookmark.note) setDraft(null)
    // A note that was not saved stays in the field.
    else save({ id: bookmark.id, note: draft }, { onSuccess: () => setDraft(null) })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation()
    if (event.key === 'Enter') submit()
    if (event.key === 'Escape') setDraft(null)
  }

  if (draft === null) {
    return (
      <button
        type="button"
        onClick={() => setDraft(bookmark.note)}
        aria-label={bookmark.note ? `Edit the note of #${bookmark.sequence}: ${bookmark.note}` : `Add a note to #${bookmark.sequence}`}
        className="group flex min-w-0 max-w-full items-start gap-1.5 rounded px-1 text-left text-sm text-content-secondary hover:bg-surface-hover"
      >
        <span className={`min-w-0 break-words whitespace-pre-wrap ${bookmark.note ? '' : 'text-content-muted'}`}>{bookmark.note || 'Add a note'}</span>
        <PencilIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-content-muted" />
      </button>
    )
  }
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <div className="min-w-0 flex-1">
        <Input
          size="sm"
          autoFocus
          aria-label="Note"
          placeholder="Why this message matters"
          maxLength={MAX_NOTE}
          value={draft}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      <Button size="sm" loading={isPending} onClick={submit}>
        Save
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
        Cancel
      </Button>
    </div>
  )
}
