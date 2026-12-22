import { describe, expect, it } from 'vitest'
import { matchRoutes } from 'react-router-dom'
import { router } from './router'
import { bucketPath } from './utils/bucketPath'

const routeOf = (path: string) => {
  const match = matchRoutes(router.routes, path)?.slice(-1)[0]
  return { path: match?.route.path, bucket: match?.params.bucketName }
}

describe('bucket routes', () => {
  it.each(['kv', 'objects'] as const)('opens an existing %s bucket named "new" and keeps the create page', (kind) => {
    expect(routeOf(`/${kind}/new`)).toEqual({ path: 'new', bucket: undefined })
    expect(routeOf(bucketPath(kind, 'new'))).toEqual({ path: ':bucketName/view', bucket: 'new' })
  })

  it.each(['kv', 'objects'] as const)('keeps the short %s path for other buckets', (kind) => {
    expect(bucketPath(kind, 'a b')).toBe(`/${kind}/a%20b`)
    expect(routeOf(bucketPath(kind, 'CONFIG'))).toEqual({ path: ':bucketName', bucket: 'CONFIG' })
  })

  it.each(['New', 'NEW'])('opens a bucket or a stream named "%s" and not the create page', (name) => {
    expect(routeOf(bucketPath('kv', name))).toEqual({ path: ':bucketName', bucket: name })
    expect(routeOf(bucketPath('objects', name))).toEqual({ path: ':bucketName', bucket: name })
    expect(matchRoutes(router.routes, `/streams/${name}`)?.some((m) => m.params.streamName === name)).toBe(true)
  })
})
