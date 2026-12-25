const PAGE_SIZE = 500
/** Ends the walk over a server that never says that a page is the last one. */
const MAX_PAGES = 100

interface Page<T> {
  items: T[]
  nextPageToken?: string
}

/** Reads a list to its end, page by page: the interface filters and sorts the whole of it. */
export async function readAllPages<T>(readPage: (request: { pageSize: number; pageToken: string }) => Promise<Page<T>>): Promise<T[]> {
  const all: T[] = []
  let pageToken = ''
  for (let page = 0; page < MAX_PAGES; page++) {
    const { items, nextPageToken } = await readPage({ pageSize: PAGE_SIZE, pageToken })
    all.push(...items)
    if (!nextPageToken) break
    pageToken = nextPageToken
  }
  return all
}
