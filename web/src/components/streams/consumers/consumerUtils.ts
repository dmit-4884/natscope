import { coversSubject, subjectsOverlap } from '@/shared/domain/subjectMatch'
import type { ConsumerInfo, StreamInfo } from '@/types/nats'

export function getFilterSubjectsArray({ config }: Pick<ConsumerInfo, 'config'>): string[] {
  if (config?.filter_subjects?.length) return config.filter_subjects
  return config?.filter_subject ? [config.filter_subject] : []
}

export function seesWholeStream(consumer: ConsumerInfo, streamSubjects: string[] | undefined): boolean {
  const filters = getFilterSubjectsArray(consumer)
  if (filters.length === 0) return true
  const subjects = streamSubjects && streamSubjects.length > 0 ? streamSubjects : ['>']
  return subjects.every((subject) => filters.some((filter) => coversSubject(filter, subject)))
}

/** Whether no new message of a stream can match any of the filters. */
export function isOutOfReach(filters: string[], { subjects, config }: Pick<StreamInfo, 'subjects' | 'config'>): boolean {
  // A stream takes the subjects of its sources too, and stores what its transform makes of them: neither is known here.
  if (filters.length === 0 || subjects.length === 0 || config.mirror || config.sources?.length || config.subject_transform?.dest) return false
  return !filters.some((filter) => subjects.some((subject) => subjectsOverlap(filter, subject)))
}
