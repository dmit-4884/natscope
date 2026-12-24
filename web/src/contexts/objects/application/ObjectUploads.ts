import type { QueryClient } from '@tanstack/react-query'
import * as api from '@/api/management'
import { describeFailure, getErrorMessage } from '@/api/errors'
import { newUploadId, uploadObject, type ObjectUpload } from '@/api/objectTransfer'
import type { ObjectInfo } from '@/types/management'
import { toast } from '@/utils/toast'
import { objectKeys } from './queries/objectKeys'

type Request = Omit<ObjectUpload, 'id' | 'replaces' | 'name'>

/** The upload of this tab. */
export type UploadState =
  | (Request & {
      phase: 'running'
      /** Bytes sent so far. */
      sent: number
      /** Everything is sent, and natscope stores the end of it. It cannot be taken back any more. */
      isStoring: boolean
    })
  | (Request & {
      phase: 'question'
      /** The version in the store, which goes when the user agrees. */
      current: ObjectInfo
      /** Somebody stored it after the user had chosen the file, or agreed to lose another version. */
      isNews: boolean
    })

const RECHECK_MS = 1_000
/** NATS confirms the last chunks and the metadata after the browser has sent all of the file. */
const RECHECKS_WHEN_SENT = 5

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Uploads one file at a time and outlives the page that started it. The state stays until the upload has ended and the
 * user has answered what it asks.
 */
export class ObjectUploads {
  private state: UploadState | null = null
  private controller = new AbortController()
  private readonly listeners = new Set<() => void>()

  getState = (): UploadState | null => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Uploads a file, or asks first when the store has one of that name. Resolves to whether it was stored. */
  async start(queryClient: QueryClient, request: Request): Promise<boolean> {
    if (this.state) return false
    this.setState({ ...request, phase: 'running', sent: 0, isStoring: false })
    try {
      // Asked first, so that a large file does not travel for nothing. The upload itself refuses an object stored meanwhile.
      const current = await this.find(request)
      if (current) return this.ask(request, current, false)
    } catch (error) {
      this.setState(null)
      toast.error(`Nothing was uploaded: cannot tell whether the store holds ${request.file.name} already. ${getErrorMessage(error)}`)
      return false
    }
    return this.send(queryClient, request)
  }

  /** Replaces the version in the question. */
  async replace(queryClient: QueryClient): Promise<boolean> {
    if (this.state?.phase !== 'question') return false
    const { connectionId, bucket, file, description, current } = this.state
    return this.send(queryClient, { connectionId, bucket, file, description }, current)
  }

  /** Stops the upload, or drops the question. */
  cancel = (): void => {
    if (this.state?.phase === 'question') this.setState(null)
    else this.controller.abort()
  }

  private async send(queryClient: QueryClient, request: Request, agreed?: ObjectInfo): Promise<boolean> {
    const { connectionId, bucket, file } = request
    const id = newUploadId()
    this.controller = new AbortController()
    const running = (sent: number) => this.setState({ ...request, phase: 'running', sent, isStoring: sent === file.size })
    running(0)
    try {
      const outcome = await uploadObject({ ...request, name: file.name, id, replaces: agreed?.nuid }, running, this.controller.signal)
      if (outcome === 'stored') return this.end(() => toast.success(`Object "${file.name}" uploaded`), true)
      if (outcome === 'canceled') return this.end(() => toast.info(`The upload of ${file.name} was canceled. ${unchanged(agreed)}`))

      const current = outcome === 'conflict' ? await this.find(request) : await this.findStored(request, id, agreed)
      if (current === 'unknown') {
        return this.end(() => toast.warning(`The connection to Natscope broke at the end of the upload, so it is unknown whether ${file.name} was stored. Look at the list before you upload it again`))
      }
      if (current?.nuid === id) {
        return this.end(() => toast.success(`Object "${file.name}" uploaded. The connection broke after that, so the answer was lost`), true)
      }
      if (current && current.nuid !== agreed?.nuid) return this.ask(request, current, true)
      if (outcome === 'unanswered') {
        return this.end(() => toast.error(`The upload of ${file.name} stopped: the connection to Natscope broke. ${unchanged(agreed)}`))
      }
      return this.end(() => toast.error(`Nothing was uploaded: ${file.name} was deleted in the meantime. Upload it again to store it anew`))
    } catch (error) {
      return this.end(() => toast.error(describeFailure(`upload ${file.name}`, error)))
    } finally {
      for (const queryKey of [
        objectKeys.list(connectionId, bucket),
        objectKeys.object(connectionId, bucket, file.name),
        objectKeys.bucket(connectionId, bucket),
        objectKeys.buckets(connectionId),
      ]) {
        void queryClient.invalidateQueries({ queryKey })
      }
    }
  }

  private async find({ connectionId, bucket, file }: Request): Promise<ObjectInfo | undefined> {
    return (await api.listObjects(connectionId, bucket)).find((object) => object.name === file.name)
  }

  /** The object after a lost answer. A file that was sent whole may be stored a little later, and one that was not never is. */
  private async findStored(request: Request, id: string, agreed: ObjectInfo | undefined): Promise<ObjectInfo | undefined | 'unknown'> {
    const isSent = this.state?.phase === 'running' && this.state.isStoring
    for (let left = isSent ? RECHECKS_WHEN_SENT : 0; ; left--) {
      try {
        const current = await this.find(request)
        if (left === 0 || current?.nuid === id || current?.nuid !== agreed?.nuid) return current
      } catch {
        if (left === 0) return isSent ? 'unknown' : agreed
      }
      await pause(RECHECK_MS)
    }
  }

  private ask(request: Request, current: ObjectInfo, isNews: boolean): false {
    if (this.listeners.size === 0) toast.warning(`${request.file.name} is not uploaded: ${request.bucket} holds another version. Open the store to decide`)
    this.setState({ ...request, phase: 'question', current, isNews })
    return false
  }

  private end(tell: () => void, isStored = false): boolean {
    this.setState(null)
    tell()
    return isStored
  }

  private setState(state: UploadState | null): void {
    const wasRunning = this.state?.phase === 'running'
    this.state = state
    if (wasRunning !== (state?.phase === 'running')) {
      if (wasRunning) window.removeEventListener('beforeunload', warnBeforeLeaving)
      else window.addEventListener('beforeunload', warnBeforeLeaving)
    }
    this.listeners.forEach((listener) => listener())
  }
}

/** Closing the tab ends the upload. */
function warnBeforeLeaving(event: BeforeUnloadEvent): void {
  event.preventDefault()
}

const unchanged = (agreed: ObjectInfo | undefined) => (agreed ? 'The store still has the version from before' : 'Nothing was stored')
