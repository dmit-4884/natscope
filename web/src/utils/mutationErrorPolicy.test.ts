import { describe, it, expect } from 'vitest'
import type { Mutation } from '@tanstack/react-query'
import { shouldToastMutationError } from './mutationErrorPolicy'

function fakeMutation({ onError, ...meta }: { onError?: () => void; silent?: boolean; action?: string }): Mutation<unknown, unknown, unknown, unknown> {
  return {
    options: { onError },
    meta,
  } as unknown as Mutation<unknown, unknown, unknown, unknown>
}

describe('shouldToastMutationError', () => {
  it('toasts when the mutation has neither a hook-level onError nor a silent meta flag', () => {
    expect(shouldToastMutationError(fakeMutation({}))).toBe(true)
  })

  it('does not toast when the mutation defines its own onError', () => {
    expect(shouldToastMutationError(fakeMutation({ onError: () => {} }))).toBe(false)
  })

  it('toasts a mutation that names its action, whatever its own onError does', () => {
    expect(shouldToastMutationError(fakeMutation({ action: 'save the note', onError: () => {} }))).toBe(true)
  })

  it('does not toast when the mutation opts out via meta.silent', () => {
    expect(shouldToastMutationError(fakeMutation({ silent: true }))).toBe(false)
    expect(shouldToastMutationError(fakeMutation({ silent: true, action: 'save the note' }))).toBe(false)
  })

  it('toasts when meta.silent is explicitly false', () => {
    expect(shouldToastMutationError(fakeMutation({ silent: false }))).toBe(true)
  })
})
