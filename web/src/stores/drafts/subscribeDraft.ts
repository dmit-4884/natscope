import { z } from 'zod'
import { createDraftStore } from './draftStore'

const MAX_RECENT_SUBJECTS = 10

const store = createDraftStore({
  name: 'subscribe',
  schema: z.object({ subjects: z.array(z.string()), recentSubjects: z.array(z.string()) }),
  empty: { subjects: [], recentSubjects: [] },
})

export function useSubscribeDraft(connectionId: string) {
  const [{ value }, patch] = store.useDraft({ connectionId })
  return [value, patch] as const
}

export function withRecentSubjects(recent: string[], subjects: string[]): string[] {
  return [...new Set([...subjects, ...recent])].slice(0, MAX_RECENT_SUBJECTS)
}
