import type { ProtoSource } from '@/api/protoSources'

/** `off` is what the user or a disabled source asks for; `failed` means that changes go unnoticed all the same. */
export type WatchState = 'on' | 'off' | 'failed'

export function watchState({ enabled, watcherEnabled, watchProblem }: ProtoSource): WatchState {
  if (!enabled || !watcherEnabled) return 'off'
  return watchProblem ? 'failed' : 'on'
}
