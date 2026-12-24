import { ConnectError } from '@connectrpc/connect'
import { ErrorInfoSchema } from '../gen/google/rpc/error_details_pb'
import { describeFailure, getErrorReason } from './errors'

/** The settings changed since an edit of them began, under their NATS names; null for any other error. */
export function changedSettings(error: unknown): string[] | null {
  if (!(error instanceof ConnectError)) return null
  const info = error.findDetails(ErrorInfoSchema).find(({ reason }) => reason === 'CONFIG_CHANGED')
  return info ? (info.metadata.fields ?? '').split(',').filter(Boolean) : null
}

/** What to tell the user about a failed update of a stream, consumer or bucket; `describe` words any other failure. */
export function describeUpdateFailure(
  noun: string,
  error: unknown,
  describe = (e: unknown) => describeFailure(`update ${noun}`, e),
): string {
  const changed = changedSettings(error)
  if (!changed) return describe(error)
  const settings = changed.map((field) => field.replace(/_/g, ' ')).join(', ')
  return `Nothing was saved: somebody changed the ${noun} while you edited it (${settings}). The form shows the new values now, so check your changes and save again.`
}

/** Whether the server refused a message because its subject has another mapping than the form knows. */
export const isMappingChanged = (error: unknown): boolean => getErrorReason(error) === 'MAPPING_CHANGED'
