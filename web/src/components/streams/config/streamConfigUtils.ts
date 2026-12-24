import type { ReplicaInfo, StreamSource } from '@/types/nats'
import { formatNsDuration, formatNumber } from '@/utils/formatters'
import { plural } from '@/utils/plural'

export interface ReplicaState {
  variant: 'success' | 'warning' | 'error'
  label: string | undefined
  detail: string
}

export function replicaState(replica: ReplicaInfo): ReplicaState {
  if (replica.offline) {
    const detail = replica.active > 0 ? `Offline, last seen ${formatNsDuration(replica.active)} ago` : 'Offline'
    return { variant: 'error', label: 'offline', detail }
  }
  if (!replica.current) {
    return replica.lag > 0
      ? { variant: 'warning', label: `${formatNumber(replica.lag)} behind`, detail: `${plural(replica.lag, 'operation')} behind the leader` }
      : { variant: 'warning', label: 'catching up', detail: 'Catching up with the leader' }
  }
  return { variant: 'success', label: undefined, detail: 'In sync with the leader' }
}

/** NATS keeps these keys itself and replaces what a client sends. */
const SERVER_METADATA = '_nats.'

/** The metadata without what NATS writes itself, which is not the user's to change; undefined for none. */
export function ownMetadata(metadata: Record<string, string> | undefined): Record<string, string> | undefined {
  const own = Object.entries(metadata ?? {}).filter(([key]) => !key.startsWith(SERVER_METADATA))
  return own.length > 0 ? Object.fromEntries(own) : undefined
}

export function isMirrorConfigured(value: { mirror?: StreamSource }): boolean {
  return !!value.mirror?.name?.trim()
}

/** Sources to send: a form row still without a stream name is left out. */
export function namedSources(sources: StreamSource[] | undefined): StreamSource[] | undefined {
  const named = (sources ?? []).filter((source) => source.name?.trim())
  return named.length > 0 ? named : undefined
}

export function normalizeSubjects(subjects: string[] | undefined): string[] {
  return (subjects ?? []).map((s) => s.trim()).filter((s) => s !== '')
}

const STREAM_NAME_FORBIDDEN = /[\s.*>/\\]/

export function validateStreamName(name: string): string | undefined {
  if (STREAM_NAME_FORBIDDEN.test(name.trim())) {
    return "A stream name cannot contain spaces, '.', '*', '>', '/' or '\\'."
  }
  return undefined
}

export function validateSubject(subject: string): string | undefined {
  const value = subject.trim()
  if (value === '') return undefined
  if (/\s/.test(value)) return 'A subject cannot contain spaces.'
  const tokens = value.split('.')
  if (tokens.some((token) => token === '')) return 'A subject cannot have empty parts (leading, trailing or doubled dots).'
  for (const [index, token] of tokens.entries()) {
    if (token.includes('>') && token !== '>') return "'>' must be a whole part of the subject."
    if (token.includes('*') && token !== '*') return "'*' must be a whole part of the subject."
    if (token === '>' && index !== tokens.length - 1) return "'>' must be the last part of the subject."
  }
  return undefined
}

/** What is wrong with one row of a subject list; a pasted list belongs into several rows. */
export function subjectRowError(subject: string): string | undefined {
  if (/\S[\s,;]+\S/.test(subject)) return 'Enter one subject per field; "+ Add Subject" adds a field.'
  return validateSubject(subject)
}
