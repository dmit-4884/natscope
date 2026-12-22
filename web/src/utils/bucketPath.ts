/** Page of a KV or object bucket. A bucket named "new" needs the longer path, as /kv/new and /objects/new create one. */
export function bucketPath(kind: 'kv' | 'objects', name: string): string {
  const path = `/${kind}/${encodeURIComponent(name)}`
  return name === 'new' ? `${path}/view` : path
}
