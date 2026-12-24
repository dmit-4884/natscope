import type { MicroEndpoint, MicroService } from '@/api/discovery'
import { schemaTypeId } from '@/api/proto'
import { matchSubject } from '@/shared/domain/subjectMatch'
import type { RequestDraft } from '@/stores/drafts/requestDraft'
import { formatNanoseconds } from '@/utils/formatters'
import type { WindowTotal } from './serviceRates'

export interface ServiceTotals {
  requests: number
  errors: number
  averageNs: number
}

export function serviceTotals(service: MicroService): ServiceTotals | null {
  const withStats = service.endpoints.filter((e) => e.stats)
  if (withStats.length === 0) return null
  let requests = 0
  let errors = 0
  let processingNs = 0
  for (const e of withStats) {
    requests += e.stats!.num_requests
    errors += e.stats!.num_errors
    processingNs += e.stats!.processing_time_ns
  }
  return { requests, errors, averageNs: requests > 0 ? processingNs / requests : 0 }
}

export function filterServices(services: MicroService[], query: string): MicroService[] {
  const q = query.trim().toLowerCase()
  if (!q) return services
  return services.filter(
    (s) =>
      s.name.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q) ||
      s.endpoints.some((e) => e.subject.toLowerCase().includes(q) || e.name.toLowerCase().includes(q)),
  )
}

export function callDraftPatch(
  endpoint: MicroEndpoint,
  draft: Pick<RequestDraft, 'subject' | 'replyTypes' | 'requestTypes'>,
): Partial<RequestDraft> {
  const method = endpoint.proto_method
  const patch: Partial<RequestDraft> = {}
  if (!sameEndpoint(draft.subject, endpoint.subject)) {
    patch.subject = endpoint.subject
    patch.payload = method ? '{}' : ''
    patch.encoding = 'auto'
    // The headers were meant for the service before.
    patch.headers = []
  }
  if (method) {
    patch.requestTypes = { ...draft.requestTypes, [endpoint.subject]: { messageType: method.input_type, sourceId: method.source_id } }
    patch.replyTypes = { ...draft.replyTypes, [endpoint.subject]: schemaTypeId(method.source_id, method.output_type) }
  }
  return patch
}

/** True when the draft already targets the endpoint, wildcard tokens filled in or not. */
function sameEndpoint(draftSubject: string, endpointSubject: string): boolean {
  const subject = draftSubject.trim()
  return subject === endpointSubject || (hasWildcard(endpointSubject) && matchSubject(subject, endpointSubject))
}

export function formatRequestRate(window: WindowTotal): string {
  const rate = window.requests / window.seconds
  if (rate === 0) return '0 req/s'
  return `${rate < 10 ? rate.toFixed(1) : Math.round(rate)} req/s`
}

export function formatErrorShare(window: WindowTotal): string {
  if (window.requests === 0) return '—'
  const share = (window.errors / window.requests) * 100
  return `${share === 0 || share >= 10 ? Math.round(share) : share.toFixed(1)}%`
}

export function formatWindowAverage(window: WindowTotal): string {
  return window.requests > 0 ? formatNanoseconds(window.processingNs / window.requests) : '—'
}

export function shortInstanceId(id: string): string {
  return id.length > 8 ? `…${id.slice(-6)}` : id
}

export function hasWildcard(subject: string): boolean {
  return subject.split('.').some((token) => token === '*' || token === '>')
}
