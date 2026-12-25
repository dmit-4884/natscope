import { NS_PER_MS } from '@/utils/duration'
import type { AuthMethod, LabelColor, SavedConnection } from '@/api/connections'
import { inboxPrefixError, jetStreamTargetErrors, parseServerUrls } from '@/contexts/connection'

/**
 * The shape `ConnectionForm` operates on. Pure data — no React. Lives in its
 * own file so the form component file can be HMR fast-refresh friendly
 * (mixed component + constant exports break fast refresh).
 */
export interface ConnectionFormData {
  name: string
  description: string
  urls: string[]
  authMethod: AuthMethod
  username: string
  password: string
  token: string
  nkeySeed: string
  credentials: string
  tls: {
    caCert: string
    clientCert: string
    clientKey: string
    skipVerify: boolean
    tlsFirst: boolean
  }
  inboxPrefix: string
  jetstreamDomain: string
  jetstreamApiPrefix: string
  /** Nanoseconds. */
  connectTimeout: number
  readOnly: boolean
  labelText: string
  labelColor: LabelColor
  /**
   * Presence of stored secrets, from the server's read-only `has_*` flags. The
   * API never returns secret values, so on edit these drive a "leave blank to
   * keep" hint; an empty secret input on submit preserves the stored value.
   */
  secretsSet: {
    password: boolean
    token: boolean
    nkeySeed: boolean
    credentials: boolean
    clientKey: boolean
  }
}

const noSecretsSet: ConnectionFormData['secretsSet'] = {
  password: false,
  token: false,
  nkeySeed: false,
  credentials: false,
  clientKey: false,
}

export const emptyTls: ConnectionFormData['tls'] = {
  caCert: '',
  clientCert: '',
  clientKey: '',
  skipVerify: false,
  tlsFirst: false,
}

export const AUTH_LABELS: Record<AuthMethod, string> = {
  none: 'None',
  userpass: 'User/Pass',
  token: 'Token',
  nkey: 'NKey',
  credentials: 'Credentials',
}

/** The most characters the server takes. */
export const MAX_CONNECTION_NAME = 256

/** What the server takes when a connection sets none. */
export const DEFAULT_CONNECT_TIMEOUT = 10_000 * NS_PER_MS

export const blankConnection: ConnectionFormData = {
  name: '',
  description: '',
  urls: [''],
  authMethod: 'none',
  username: '',
  password: '',
  token: '',
  nkeySeed: '',
  credentials: '',
  tls: emptyTls,
  inboxPrefix: '',
  jetstreamDomain: '',
  jetstreamApiPrefix: '',
  connectTimeout: DEFAULT_CONNECT_TIMEOUT,
  readOnly: false,
  labelText: '',
  labelColor: 'gray',
  secretsSet: noSecretsSet,
}

export function formFromConnection(c: SavedConnection): ConnectionFormData {
  return {
    ...blankConnection,
    name: c.name,
    description: c.description ?? '',
    urls: c.urls.length > 0 ? [...c.urls] : [''],
    authMethod: c.auth?.method ?? 'none',
    username: c.auth?.username ?? '',
    tls: {
      ...emptyTls,
      caCert: c.tls?.caCert ?? '',
      clientCert: c.tls?.clientCert ?? '',
      skipVerify: c.tls?.skipVerify ?? false,
      tlsFirst: c.tls?.tlsFirst ?? false,
    },
    inboxPrefix: c.connection?.inboxPrefix ?? '',
    jetstreamDomain: c.connection?.jetstreamDomain ?? '',
    jetstreamApiPrefix: c.connection?.jetstreamApiPrefix ?? '',
    connectTimeout: c.connection?.connectTimeout ? c.connection.connectTimeout * NS_PER_MS : DEFAULT_CONNECT_TIMEOUT,
    readOnly: c.readOnly,
    labelText: c.label?.text ?? '',
    labelColor: c.label?.color ?? 'gray',
    secretsSet: {
      password: c.auth?.hasPassword ?? false,
      token: c.auth?.hasToken ?? false,
      nkeySeed: c.auth?.hasNkeySeed ?? false,
      credentials: !!c.auth && (c.auth.hasCredentials || c.auth.hasJwt),
      clientKey: c.tls?.hasClientKey ?? false,
    },
  }
}

/** The name of a connection the user gave none: its first server, without the credentials the address may hold. */
export function serverName(urls: string[]): string {
  const first = urls.join(',').split(',').map((url) => url.trim()).find(Boolean) ?? ''
  return first.replace(/^([a-z]+:\/\/)?.*@/i, '$1')
}

/** Changes the servers, and the name with them as long as it is the one they gave. */
export function withServers(form: ConnectionFormData, urls: string[]): ConnectionFormData {
  const isTheirName = form.name !== '' && form.name === serverName(form.urls)
  return { ...form, urls, name: isTheirName ? serverName(urls) : form.name }
}

export interface ConnectionErrors {
  /** One per server. */
  urls?: (string | undefined)[]
  auth?: string
  inboxPrefix?: string
  jetstreamDomain?: string
  jetstreamApiPrefix?: string
}

/** Without its value a chosen method would be dropped, and the connection would open without any. */
function authError({ authMethod, username, token, nkeySeed, credentials, secretsSet }: ConnectionFormData): string | undefined {
  switch (authMethod) {
    case 'userpass':
      return username.trim() ? undefined : 'Enter the user name, or choose None'
    case 'token':
      return token.trim() || secretsSet.token ? undefined : 'Enter the token, or choose None'
    case 'nkey':
      return nkeySeed.trim() || secretsSet.nkeySeed ? undefined : 'Paste the seed or upload the .nk file, or choose None'
    case 'credentials':
      return credentials.trim() || secretsSet.credentials ? undefined : 'Paste or upload the .creds file, or choose None'
    default:
      return undefined
  }
}

/** What has to be corrected before the form is tested or saved; null for nothing. */
export function connectionErrors(form: ConnectionFormData): ConnectionErrors | null {
  const servers = parseServerUrls(form.urls)
  const target = jetStreamTargetErrors(form.jetstreamDomain, form.jetstreamApiPrefix)
  const errors: ConnectionErrors = {
    urls: servers.valid ? undefined : servers.errors,
    auth: authError(form),
    inboxPrefix: inboxPrefixError(form.inboxPrefix),
    jetstreamDomain: target.domain,
    jetstreamApiPrefix: target.prefix,
  }
  return Object.values(errors).some(Boolean) ? errors : null
}

/** A free name for the copy of a connection, such as "prod (copy 2)"; a long one is cut to what the server takes. */
export function copyName(name: string, taken: string[]): string {
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? ' (copy)' : ` (copy ${i})`
    const copy = [...name].slice(0, MAX_CONNECTION_NAME - suffix.length).join('').trimEnd() + suffix
    if (!taken.includes(copy)) return copy
  }
}

const SECRETS_OF = {
  none: [],
  userpass: ['hasPassword'],
  token: ['hasToken'],
  nkey: ['hasNkeySeed'],
  credentials: ['hasCredentials', 'hasJwt'],
} as const

/** Whether the login of a connection has its secret stored. */
export function hasLoginSecret({ auth }: SavedConnection): boolean {
  return !!auth && SECRETS_OF[auth.method].some((secret) => auth[secret])
}

/** Whether the login of a connection has no secret, as after an import: a workspace file carries none. */
export function lacksCredentials(connection: SavedConnection): boolean {
  const { auth, secretsMissing } = connection
  return !secretsMissing && !!auth && auth.method !== 'none' && !hasLoginSecret(connection)
}

/** The secret the form holds for its chosen login, empty for none. */
export function typedSecret({ authMethod, password, token, nkeySeed, credentials }: ConnectionFormData): string {
  return { none: '', userpass: password, token, nkey: nkeySeed, credentials }[authMethod]
}
