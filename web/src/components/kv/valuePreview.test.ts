import { describe, expect, it } from 'vitest'
import { encodeKVValue } from '@/api/management'
import { binaryLine, clip, valueLine } from './valuePreview'

describe('valueLine', () => {
  it('ends with an ellipsis only when something is left out', () => {
    expect(valueLine(encodeKVValue('значение'))).toBe('значение')
    expect(valueLine(encodeKVValue('значение'), 5_000)).toBe('значение…')
    expect(valueLine(encodeKVValue('a\r\nb'))).toBe('a b')
    expect(valueLine(encodeKVValue('x'.repeat(81)))).toBe(`${'x'.repeat(80)}…`)
  })

  it('gives the size of a binary value', () => {
    expect(valueLine(encodeKVValue(new Uint8Array([8, 0xff])))).toBe('2 B')
  })
})

describe('clip', () => {
  it('does not cut a character in half', () => {
    expect(clip('a😀b', 2)).toBe('a')
    expect(clip('a😀b', 3)).toBe('a😀')
  })
})

describe('binaryLine', () => {
  it('shows how the bytes begin', () => {
    expect(binaryLine(new Uint8Array([8, 0x96, 1]))).toBe('Binary, 3 B: 08 96 01')
    expect(binaryLine(new Uint8Array(40))).toMatch(/^Binary, 40 B: (00 ){32}…$/)
  })
})
