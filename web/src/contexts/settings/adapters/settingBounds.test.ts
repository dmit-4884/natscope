import { describe, expect, it } from 'vitest'
import { SETTING_BOUNDS } from './settingBounds'

describe('SETTING_BOUNDS', () => {
  it('are the ones the server enforces, see user_settings.proto', () => {
    expect(SETTING_BOUNDS).toEqual({
      maxPayloadBytesInList: { min: 0, max: 64 * 1024 * 1024 },
      maxDisplayRate: { min: 0, max: 10_000 },
      publishTimeoutSec: { min: 1, max: 300 },
    })
  })
})
