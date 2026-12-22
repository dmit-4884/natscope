import { describe, it, expect, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import type { MappingItem } from '@/contexts/mappings'
import { useConnectionImportExport } from './useConnectionImportExport'

const hoisted = vi.hoisted(() => ({ downloadBlob: vi.fn() }))
vi.mock('@/utils/download', () => hoisted)

const grpcMapping: MappingItem = {
  id: 'm1',
  pattern: 'orders.>',
  messageType: 'shop.Order',
  sourceId: 'src-1',
  framing: { kind: 'custom', schemaId: 0, prefix: new Uint8Array([0xca, 0xfe]), suffix: new Uint8Array() },
  createdAt: 0,
  updatedAt: 0,
}

describe('useConnectionImportExport', () => {
  it('round-trips mapping framing', async () => {
    const importMappings = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() =>
      useConnectionImportExport({ connections: [], mappings: [grpcMapping], createConnection: vi.fn(), importMappings }),
    )

    result.current.handleExport()
    const exported = hoisted.downloadBlob.mock.lastCall?.[0] as string
    expect(JSON.parse(exported).mappings[0].framing).toEqual({ kind: 'custom', prefixHex: 'cafe' })

    const config = JSON.parse(exported)
    config.mappings.push({ pattern: 'bad.>', messageType: 'x.Y', sourceId: 'src-1', framing: { kind: 'zip' } })
    const file = new File([JSON.stringify(config)], 'config.json')
    result.current.handleImport({ target: { files: [file] } } as unknown as React.ChangeEvent<HTMLInputElement>)

    await waitFor(() => expect(importMappings).toHaveBeenCalled())
    expect(importMappings.mock.lastCall?.[0]).toEqual([
      { pattern: 'orders.>', messageType: 'shop.Order', sourceId: 'src-1', framing: grpcMapping.framing },
    ])
  })

  it('round-trips the TLS settings without the client certificate and its key', async () => {
    const createConnection = vi.fn().mockResolvedValue(undefined)
    const connection = {
      id: 'c1',
      name: 'private',
      urls: ['tls://private:4222'],
      tls: { caCert: 'CA', clientCert: 'CERT', clientKey: 'KEY', skipVerify: true, tlsFirst: true, hasClientKey: true },
      readOnly: false,
      createdAt: 0,
      updatedAt: 0,
    }
    const { result, rerender } = renderHook(
      ({ connections }) => useConnectionImportExport({ connections, mappings: [], createConnection, importMappings: vi.fn() }),
      { initialProps: { connections: [connection] } },
    )
    result.current.handleExport()
    const exported = hoisted.downloadBlob.mock.lastCall?.[0] as string
    expect(exported).not.toMatch(/CERT|KEY/)

    rerender({ connections: [] })
    result.current.handleImport({
      target: { files: [new File([exported], 'config.json')] },
    } as unknown as React.ChangeEvent<HTMLInputElement>)

    await waitFor(() => expect(createConnection).toHaveBeenCalled())
    expect(createConnection.mock.lastCall?.[0].tls).toMatchObject({ caCert: 'CA', skipVerify: true, tlsFirst: true })
    expect(createConnection.mock.lastCall?.[0].tls.clientCert).toBeUndefined()
  })

  it('keeps a connection read-only and labelled on import', async () => {
    const createConnection = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() =>
      useConnectionImportExport({ connections: [], mappings: [], createConnection, importMappings: vi.fn() }),
    )
    const config = {
      version: 2,
      connections: [{ name: 'prod', urls: ['nats://prod:4222'], readOnly: true, label: { text: 'PROD', color: 'red' } }],
    }

    result.current.handleImport({
      target: { files: [new File([JSON.stringify(config)], 'config.json')] },
    } as unknown as React.ChangeEvent<HTMLInputElement>)

    await waitFor(() => expect(createConnection).toHaveBeenCalled())
    expect(createConnection.mock.lastCall?.[0]).toMatchObject({ readOnly: true, label: { text: 'PROD', color: 'red' } })
  })

  it('keeps the JetStream domain and inbox prefix on import and refuses a malformed one', async () => {
    const createConnection = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() =>
      useConnectionImportExport({ connections: [], mappings: [], createConnection, importMappings: vi.fn() }),
    )
    const config = {
      version: 2,
      connections: [
        { name: 'leaf', urls: ['nats://leaf:4222'], connection: { jetstreamDomain: 'hub', inboxPrefix: '_INBOX_app', noEcho: false } },
        { name: 'broken', urls: ['nats://leaf:4222'], connection: { jetstreamDomain: 'a.b' } },
      ],
    }

    result.current.handleImport({
      target: { files: [new File([JSON.stringify(config)], 'config.json')] },
    } as unknown as React.ChangeEvent<HTMLInputElement>)

    await waitFor(() => expect(createConnection).toHaveBeenCalled())
    expect(createConnection).toHaveBeenCalledTimes(1)
    expect(createConnection.mock.lastCall?.[0]).toMatchObject({
      name: 'leaf',
      connection: { jetstreamDomain: 'hub', inboxPrefix: '_INBOX_app' },
    })
  })
})
