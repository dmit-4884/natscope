/** Adapters: proto/API ↔ domain converters. */

export { toApiAuthConfig, type AuthConfigInput } from './toApiAuthConfig'
export { toApiTlsConfig } from './toApiTlsConfig'
export { inboxPrefixError, jetStreamTargetErrors, toApiConnectionConfig } from './toApiConnectionConfig'
