import { create } from '@bufbuild/protobuf'
import {
  AuthConfigSchema,
  AuthMethod as ProtoAuthMethod,
  type AuthConfig as ProtoAuthConfig,
} from '@/gen/types/nats/nats_connection_pb'
import type { AuthMethod } from '@/api/connections'
import type { AuthConfig } from '../domain/value-objects/AuthConfig'

const DOMAIN_TO_PROTO: Record<AuthMethod, ProtoAuthMethod> = {
  none: ProtoAuthMethod.UNSPECIFIED,
  userpass: ProtoAuthMethod.USER_PASSWORD,
  token: ProtoAuthMethod.TOKEN,
  nkey: ProtoAuthMethod.NKEY,
  credentials: ProtoAuthMethod.CREDENTIALS,
}

export function toApiAuthConfig(
  config: AuthConfig | undefined | null,
  opts: { explicit: boolean } = { explicit: false },
): ProtoAuthConfig | undefined {
  if (!config || config.isNone()) {
    if (!opts.explicit) return undefined
    return create(AuthConfigSchema, { method: ProtoAuthMethod.UNSPECIFIED })
  }
  return create(AuthConfigSchema, {
    method: DOMAIN_TO_PROTO[config.method],
    username: config.username,
    password: config.password,
    token: config.token,
    nkeySeed: config.nkeySeed,
    credentials: config.credentials,
    jwt: config.jwt,
  })
}
