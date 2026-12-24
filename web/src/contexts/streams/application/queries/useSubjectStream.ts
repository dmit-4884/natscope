import { useCallback } from 'react'
import { matchSubject } from '@/shared/domain/subjectMatch'
import type { StreamInfo } from '@/types/nats'
import { useStreams } from './useStreamList'

/** Finds the stream that stores what is published on a subject: null for none, undefined while nobody knows. */
export function useSubjectStream(connectionId: string | null): (subject: string) => StreamInfo | null | undefined {
  const { data } = useStreams(connectionId)
  const streams = data?.streams
  return useCallback(
    (subject: string) => streams && (streams.find((s) => s.subjects?.some((pattern) => matchSubject(subject, pattern))) ?? null),
    [streams],
  )
}
