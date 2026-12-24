import { expect, it } from 'vitest'
import { keyNameError } from './keyName'

it.each(['a', 'a.b.c', 'a-b_c=d/e', '123', ''])('takes %j', (name) => {
  expect(keyNameError(name)).toBeNull()
})

it.each(['ключ', 'a b', '.a', 'a.', 'a..b', 'a*', 'a:b'])('refuses %j', (name) => {
  expect(keyNameError(name)).toContain('NATS clients refuse')
})
