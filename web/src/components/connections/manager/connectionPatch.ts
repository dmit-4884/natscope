import type { CreateConnectionRequest, SavedConnection, TestConnectionRequest, UpdateConnectionRequest } from '@/api/connections'
import { AuthConfig, parseServerUrls, toApiAuthConfig, toApiConnectionConfig, toApiTlsConfig } from '@/contexts/connection'
import { stableJson } from '@/utils/stableJson'
import { DEFAULT_CONNECT_TIMEOUT, serverName, type ConnectionFormData } from './connectionFormData'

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

const NS_PER_MS = 1_000_000

function connectionConfig(form: ConnectionFormData, saved: SavedConnection['connection']) {
  const connectTimeout = form.connectTimeout === DEFAULT_CONNECT_TIMEOUT ? undefined : form.connectTimeout / NS_PER_MS
  return toApiConnectionConfig(saved, { ...form, connectTimeout })
}

const nameOf = (form: ConnectionFormData) => form.name.trim() || serverName(form.urls)

function labelOf(form: ConnectionFormData) {
  const text = form.labelText.trim()
  return text ? { text, color: form.labelColor } : null
}

export function newConnection(form: ConnectionFormData): CreateConnectionRequest {
  return {
    name: nameOf(form),
    description: form.description.trim() || undefined,
    urls: parseServerUrls(form.urls).urls,
    auth: toApiAuthConfig(buildAuth(form, { explicit: false })),
    tls: toApiTlsConfig(form.tls, { explicit: false }),
    connection: connectionConfig(form, undefined),
    readOnly: form.readOnly,
    label: labelOf(form) ?? undefined,
  }
}

/** A test of what the form holds. A secret left blank is the stored one of `saved`. */
export function connectionTest(form: ConnectionFormData, saved: SavedConnection | undefined): TestConnectionRequest {
  const explicit = saved !== undefined
  return {
    urls: parseServerUrls(form.urls).urls,
    auth: toApiAuthConfig(buildAuth(form, { explicit }), { explicit }),
    tls: toApiTlsConfig(form.tls, { explicit }),
    connection: connectionConfig(form, saved?.connection),
    connectionId: saved?.id,
  }
}

/** The authentication of the form. `explicit` keeps one without any value, which tells the server to clear or change the method. */
function buildAuth(form: ConnectionFormData, { explicit }: { explicit: boolean }): AuthConfig | undefined {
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

  const patch: UpdateConnectionRequest = {}
  if (differs(nameOf)) patch.name = nameOf(form)
  if (differs((from) => from.description.trim())) patch.description = form.description.trim()
  if (differs((from) => parseServerUrls(from.urls).urls)) patch.urls = parseServerUrls(form.urls).urls
  if (differs(auth)) patch.auth = auth(form)
  if (differs(tls)) patch.tls = tls(form)
  if (differs((from) => [from.inboxPrefix.trim(), from.jetstreamDomain.trim(), from.jetstreamApiPrefix.trim(), from.connectTimeout])) {
    patch.connection = connectionConfig(form, saved)
  }
  if (differs((from) => from.readOnly)) patch.readOnly = form.readOnly
  if (differs(labelOf)) patch.label = labelOf(form)
  return patch
}

/** Whether the connection may reach another server or account after the update. */
export function changesDestination(patch: UpdateConnectionRequest): boolean {
  return !!(patch.urls ?? patch.auth ?? patch.tls ?? patch.connection)
}
