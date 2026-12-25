export const bookmarkKeys = {
  all: ['bookmarks'] as const,
  list: (connectionId: string | null) => ['bookmarks', connectionId] as const,
}
