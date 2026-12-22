import { BASE_URL } from './grpc/transport'

const OBJECTS_URL = `${BASE_URL}/api/objects`

export function objectDownloadUrl(connectionId: string, bucket: string, name: string): string {
  return `${OBJECTS_URL}?${new URLSearchParams({ connection: connectionId, bucket, name })}`
}

export interface ObjectUpload {
  file: File
  description?: string
  /** Overwrites an object of this name. Without it the server stores new objects only. */
  replace?: boolean
}

/**
 * What became of an upload. `exists`: the name is taken and `replace` is off, so the store is as it was. `interrupted`:
 * the connection broke. The server refuses a taken name before it reads the file, and a browser that is still sending a
 * large one can report that refusal as a broken connection.
 */
export type UploadOutcome = 'stored' | 'exists' | 'interrupted'

export async function uploadObject(
  connectionId: string,
  bucket: string,
  { file, description, replace }: ObjectUpload,
): Promise<UploadOutcome> {
  const query = new URLSearchParams({ connection: connectionId, bucket, name: file.name })
  if (description) query.set('description', description)
  if (!replace) query.set('create', 'true')
  const response = await fetch(`${OBJECTS_URL}?${query}`, { method: 'PUT', body: file }).catch(() => null)
  if (!response) return 'interrupted'
  if (response.ok) return 'stored'
  if (response.status === 409 && !replace) return 'exists'
  const body = (await response.json().catch(() => null)) as { message?: string } | null
  throw new Error(body?.message ?? `Upload failed: HTTP ${response.status}`)
}
