import type { SavedConnection, UpdateConnectionRequest } from '@/api/connections'
import { AuthConfig, parseServerUrls, toApiAuthConfig, toApiConnectionConfig, toApiTlsConfig } from '@/contexts/connection'
import { stableJson } from '@/utils/stableJson'
import type { ConnectionFormData } from './connectionFormData'

function authFields(form: ConnectionFormData) {
  switch (form.authMethod) {
    case 'userpass':
      return { username: form.username || undefined, password: form.password || undefined }
    case 'token':
      return { token: form.token || undefined }
    case 'nkey':
      return { nkeySeed: form.nkeySeed || undefined }
    case 'credentials':
      return { credentials: form.credentials || undefined }
    default:
      return {}
  }
}

/** The authentication of the form. `explicit` keeps one without any value, which tells the server to clear or change the method. */
export function buildAuth(form: ConnectionFormData, { explicit }: { explicit: boolean }): AuthConfig | undefined {
  const fields = authFields(form)
  if (!explicit && !Object.values(fields).some(Boolean)) return undefined
  return AuthConfig.fromTrusted({ method: form.authMethod, ...fields })
}

/**
 * The update that carries the user's edits: the groups of the form that differ from the loaded ones. A group the user
 * left alone stays out, so saving does not bring back what somebody else has changed since the form was loaded.
 */
export function connectionPatch(
  form: ConnectionFormData,
  loaded: ConnectionFormData,
  saved: SavedConnection['connection'],
): UpdateConnectionRequest {
  const differs = (group: (from: ConnectionFormData) => unknown) => stableJson(group(form)) !== stableJson(group(loaded))
  const auth = (from: ConnectionFormData) => toApiAuthConfig(buildAuth(from, { explicit: true }), { explicit: true })
  const tls = (from: ConnectionFormData) => toApiTlsConfig(from.tls, { explicit: true })
  const label = (from: ConnectionFormData) =>
    from.labelText.trim() ? { text: from.labelText.trim(), color: from.labelColor } : null

  const patch: UpdateConnectionRequest = {}
  if (differs((from) => from.name.trim())) patch.name = form.name.trim()
  if (differs((from) => from.description.trim())) patch.description = form.description.trim()
  if (differs((from) => parseServerUrls(from.urls).urls)) patch.urls = parseServerUrls(form.urls).urls
  if (differs(auth)) patch.auth = auth(form)
  if (differs(tls)) patch.tls = tls(form)
  if (differs((from) => [from.inboxPrefix.trim(), from.jetstreamDomain.trim(), from.jetstreamApiPrefix.trim()])) {
    patch.connection = toApiConnectionConfig(saved, form)
  }
  if (differs((from) => from.readOnly)) patch.readOnly = form.readOnly
  if (differs(label)) patch.label = label(form)
  return patch
}

/** Whether the connection may reach another server or account after the update. */
export function changesDestination(patch: UpdateConnectionRequest): boolean {
  return !!(patch.urls ?? patch.auth ?? patch.tls ?? patch.connection)
}
