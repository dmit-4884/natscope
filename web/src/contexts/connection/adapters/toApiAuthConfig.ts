import { create } from '@bufbuild/protobuf'
import {
  AuthConfigSchema,
  AuthMethod as ProtoAuthMethod,
  type AuthConfig as ProtoAuthConfig,
} from '@/gen/types/nats/nats_connection_pb'
import type { AuthMethod } from '@/api/connections'

/** A login as the form holds it. */
export interface AuthConfigInput {
  method: AuthMethod
  username?: string
  password?: string
  token?: string
  nkeySeed?: string
  credentials?: string
}

const DOMAIN_TO_PROTO: Record<AuthMethod, ProtoAuthMethod> = {
  none: ProtoAuthMethod.UNSPECIFIED,
  userpass: ProtoAuthMethod.USER_PASSWORD,
  token: ProtoAuthMethod.TOKEN,
  nkey: ProtoAuthMethod.NKEY,
  credentials: ProtoAuthMethod.CREDENTIALS,
}

export function toApiAuthConfig(
  login: AuthConfigInput | undefined,
  opts: { explicit: boolean } = { explicit: false },
): ProtoAuthConfig | undefined {
  if (!login || login.method === 'none') {
    if (!opts.explicit) return undefined
    return create(AuthConfigSchema, { method: ProtoAuthMethod.UNSPECIFIED })
  }
  return create(AuthConfigSchema, {
    ...login,
    method: DOMAIN_TO_PROTO[login.method],
  })
}
