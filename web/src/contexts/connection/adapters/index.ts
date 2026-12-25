/** Adapters: proto/API ↔ domain converters. */

export { toApiAuthConfig, type AuthConfigInput } from './toApiAuthConfig'
export { toApiTlsConfig, type TlsConfigInput } from './toApiTlsConfig'
export { inboxPrefixError, jetStreamTargetErrors, toApiConnectionConfig } from './toApiConnectionConfig'
