import { describe, it, expect } from 'vitest'
import { StreamConfig } from './StreamConfig'

describe('StreamConfig', () => {
  const defaultApiConfig = {
    name: 'ORDERS', retention: 'limits' as const,
    max_msgs: 1000,
    max_bytes: 1048576,
    max_age: 86400000000000, // 1 day in nanoseconds
  }

  describe('fromApi', () => {
    it('creates config with required fields', () => {
      const config = StreamConfig.fromApi(defaultApiConfig)
      expect(config.retention).toBe('limits')
      expect(config.maxMessages).toBe(1000)
      expect(config.maxBytes).toBe(1048576)
      expect(config.maxAge).toBe(86400000000000)
    })

    it('uses defaults for optional fields', () => {
      const config = StreamConfig.fromApi(defaultApiConfig)
      expect(config.storage).toBe('file')
      expect(config.numReplicas).toBe(1)
      expect(config.isSealed).toBe(false)
    })

    it('overrides optional fields when provided', () => {
      const config = StreamConfig.fromApi({
        ...defaultApiConfig,
        storage: 'memory',
        discard: 'new',
        num_replicas: 3,
        sealed: true,
        deny_delete: true,
        deny_purge: true,
      })
      expect(config.storage).toBe('memory')
      expect(config.numReplicas).toBe(3)
      expect(config.isSealed).toBe(true)
    })
  })
})
