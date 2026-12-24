import { BASE_URL } from './grpc/transport'

const OBJECTS_URL = `${BASE_URL}/api/objects`

export interface ObjectAddress {
  connectionId: string
  bucket: string
  name: string
}

function objectUrl({ connectionId, bucket, name }: ObjectAddress, query: Record<string, string> = {}): string {
  return `${OBJECTS_URL}?${new URLSearchParams({ connection: connectionId, bucket, name, ...query })}`
}

export function objectDownloadUrl(address: ObjectAddress): string {
  return objectUrl(address)
}

const NOT_FOUND = 404
const CONFLICT = 409

const messageOf = (body: string, status: number): string => {
  try {
    const { message } = JSON.parse(body) as { message?: string }
    if (message) return message
  } catch {
    /* not an answer of natscope */
  }
  return `HTTP ${status}`
}

/** Whether the version `nuid` of an object can be downloaded. Throws the reason when it is there and still cannot. */
export async function checkObject(address: ObjectAddress, nuid: string, signal?: AbortSignal): Promise<'ready' | 'gone' | 'replaced'> {
  const response = await fetch(objectUrl(address, { check: nuid }), { signal })
  if (response.ok) return 'ready'
  if (response.status === NOT_FOUND) return 'gone'
  if (response.status === CONFLICT) return 'replaced'
  throw new Error(messageOf(await response.text(), response.status))
}

export interface ObjectUpload extends ObjectAddress {
  file: File
  /** Names the new version, so that it can be recognized when the answer is lost. */
  id: string
  /** An object that is replaced keeps its description when this is empty. */
  description?: string
  /** The `nuid` of the version to replace. Without it the server stores new objects only. */
  replaces?: string
}

/** An id no version has yet. */
export function newUploadId(): string {
  // crypto.randomUUID is missing on a page opened over plain http by the name of the machine.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * What became of an upload. `conflict`: the store holds another version than the one to replace, or one where there was to
 * be none, and is as it was. `unanswered`: the connection broke, before or after the file was stored. The server refuses a
 * conflict before it reads the file, and a browser that is still sending a large one can report that as a broken connection.
 */
export type UploadOutcome = 'stored' | 'conflict' | 'unanswered' | 'canceled'

/** Sends a file. `onSent` gets the bytes on their way so far; fetch has no word for them, hence the old API. */
export function uploadObject(
  { file, id, description, replaces, ...address }: ObjectUpload,
  onSent: (bytes: number) => void,
  signal: AbortSignal,
): Promise<UploadOutcome> {
  const query = { id, ...(description && { description }), ...(replaces ? { replace: replaces } : { create: 'true' }) }
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('PUT', objectUrl(address, query))
    request.upload.onprogress = ({ loaded }) => onSent(Math.min(loaded, file.size))
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) resolve('stored')
      else if (request.status === CONFLICT) resolve('conflict')
      else reject(new Error(messageOf(request.responseText, request.status)))
    }
    request.onerror = () => resolve('unanswered')
    request.onabort = () => resolve('canceled')
    signal.addEventListener('abort', () => request.abort())
    request.send(file)
  })
}
