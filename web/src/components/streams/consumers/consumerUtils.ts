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

type Subjects = Pick<StreamInfo, 'subjects' | 'config'>

/** What a transform puts in place of one token; the functions that make several tokens of one are not among them. */
const ONE_TOKEN = /^(\$\d+|\{\{\s*(wildcard|partition)\s*\(.*\)\s*\}\})$/i

/**
 * The subjects new messages are stored on, or null when nobody can tell: a stream takes the subjects of its sources too,
 * and a transform may split a subject.
 */
function storedSubjects({ subjects, config }: Subjects): string[] | null {
  if (subjects.length === 0 || config.mirror || config.sources?.length) return null
  const { src, dest } = config.subject_transform ?? {}
  if (!dest) return subjects
  const tokens = dest.split(/\.(?![^{]*\}\})/)
  if (tokens.some((token) => /[{$]/.test(token) && !ONE_TOKEN.test(token))) return null
  const untouched = subjects.filter((subject) => !coversSubject(src || '>', subject))
  return [...untouched, tokens.map((token) => (ONE_TOKEN.test(token) ? '*' : token)).join('.')]
}

/** What to say of the messages of a stream next to a filter that matches none of them. */
export function describeStored(stream: Pick<StreamInfo, 'name'> & Subjects): string {
  const isRenamed = !!stream.config.subject_transform?.dest
  return `Stream ${stream.name} ${isRenamed ? 'stores its messages on' : 'takes'} ${(storedSubjects(stream) ?? stream.subjects).join(', ')}`
}

/** Whether no new message of a stream can match any of the filters. */
export function isOutOfReach(filters: string[], stream: Subjects): boolean {
  const stored = storedSubjects(stream)
  return filters.length > 0 && stored !== null && !filters.some((filter) => stored.some((subject) => subjectsOverlap(filter, subject)))
}
