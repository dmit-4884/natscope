import type { NoAnswerError } from './noAnswer'

const PROBE_MS = 2_000

/** Asks natscope for anything at all; resolves to null once it answers, or to the reason it does not. */
export type Probe = () => Promise<NoAnswerError | null>

/**
 * Whether natscope answers. A call without an answer is a reason to ask again: one lost call is no outage, and while an
 * outage lasts, natscope is asked every two seconds, so that everybody learns when it is back.
 */
export class NatscopeLink {
  private failure: NoAnswerError | null = null
  private probing = false
  private readonly listeners = new Set<() => void>()
  private readonly backListeners = new Set<() => void>()

  constructor(private readonly probe: Probe) {}

  /** Why natscope does not answer; null while it does. */
  getFailure = (): NoAnswerError | null => this.failure

  /** Called when `getFailure` changes. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Called when natscope answers again after a call that got no answer. */
  onBack(listener: () => void): () => void {
    this.backListeners.add(listener)
    return () => void this.backListeners.delete(listener)
  }

  /** Report a call that got no answer. */
  noAnswer(): void {
    if (this.probing) return
    this.probing = true
    void this.probeUntilBack()
  }

  private async probeUntilBack(): Promise<void> {
    for (;;) {
      const failure = await this.probe()
      this.setFailure(failure)
      if (!failure) break
      await new Promise((resolve) => setTimeout(resolve, PROBE_MS))
    }
    this.probing = false
    this.backListeners.forEach((listener) => listener())
  }

  private setFailure(failure: NoAnswerError | null): void {
    if (failure?.message === this.failure?.message) return
    this.failure = failure
    this.listeners.forEach((listener) => listener())
  }
}
