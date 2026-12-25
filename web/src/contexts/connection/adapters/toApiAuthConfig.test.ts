import { describe, it, expect } from 'vitest'
import { AuthMethod as ProtoAuthMethod } from '@/gen/types/nats/nats_connection_pb'
import { toApiAuthConfig } from './toApiAuthConfig'

describe('toApiAuthConfig', () => {
  it('returns undefined for none when not explicit (leave auth untouched)', () => {
    const result = toApiAuthConfig({ method: 'none' })
    expect(result).toBeUndefined()
  })

  it('returns undefined for no login when not explicit', () => {
    expect(toApiAuthConfig(undefined)).toBeUndefined()
  })

  it('emits AUTH_METHOD_UNSPECIFIED for none when explicit, never undefined', () => {
    const result = toApiAuthConfig({ method: 'none' }, { explicit: true })
    expect(result).toBeDefined()
    expect(result?.method).toBe(ProtoAuthMethod.UNSPECIFIED)
  })

  it('emits AUTH_METHOD_UNSPECIFIED for no login when explicit', () => {
    const result = toApiAuthConfig(undefined, { explicit: true })
    expect(result).toBeDefined()
    expect(result?.method).toBe(ProtoAuthMethod.UNSPECIFIED)
  })

  it('carries method and material through for a login regardless of explicit', () => {
    const result = toApiAuthConfig({ method: 'token', token: 'secret-token' }, { explicit: true })
    expect(result?.method).toBe(ProtoAuthMethod.TOKEN)
    expect(result?.token).toBe('secret-token')
  })
})
