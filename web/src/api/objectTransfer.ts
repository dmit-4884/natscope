import { BASE_URL } from './grpc/transport'

const OBJECTS_URL = `${BASE_URL}/api/objects`

export function objectDownloadUrl(connectionId: string, bucket: string, name: string): string {
  return `${OBJECTS_URL}?${new URLSearchParams({ connection: connectionId, bucket, name })}`
}

export interface ObjectUpload {
  file: File
  /** An object that is replaced keeps its description when this is empty. */
  description?: string
  /** The `nuid` of the version to replace. Without it the server stores new objects only. */
  replaces?: string
}

/**
 * What became of an upload. `conflict`: the store holds another version than the one to replace, or one where there was
 * to be none, and is as it was. `interrupted`: the connection broke. The server refuses a conflict before it reads the
 * file, and a browser that is still sending a large one can report that refusal as a broken connection.
 */
export type UploadOutcome = 'stored' | 'conflict' | 'interrupted'

export async function uploadObject(
  connectionId: string,
  bucket: string,
  { file, description, replaces }: ObjectUpload,
): Promise<UploadOutcome> {
  const query = new URLSearchParams({ connection: connectionId, bucket, name: file.name })
  if (description) query.set('description', description)
  if (replaces) query.set('replace', replaces)
  else query.set('create', 'true')
  const response = await fetch(`${OBJECTS_URL}?${query}`, { method: 'PUT', body: file }).catch(() => null)
  if (!response) return 'interrupted'
  if (response.ok) return 'stored'
  if (response.status === 409) return 'conflict'
  const body = (await response.json().catch(() => null)) as { message?: string } | null
  throw new Error(body?.message ?? `Upload failed: HTTP ${response.status}`)
}
