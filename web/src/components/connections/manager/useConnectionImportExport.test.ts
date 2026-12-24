import { beforeEach, describe, it, expect, vi } from 'vitest'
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

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }))
vi.mock('@/utils/toast', () => ({ toast }))

const sources = {
  loadSources: async () => [{ id: 'src-1', name: 'shop' }],
  loadFingerprints: async () => ['old', 'new'],
}

describe('useConnectionImportExport', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('round-trips the framing and the pin of a mapping', async () => {
    const importMappings = vi.fn().mockResolvedValue({ created: 1, updated: 0 })
    const { result } = renderHook(() =>
      useConnectionImportExport({
        connections: [], mappings: [{ ...grpcMapping, pinnedFingerprint: 'old' }], createConnection: vi.fn(), importMappings, ...sources,
      }),
    )

    await result.current.handleExport()
    const exported = hoisted.downloadBlob.mock.lastCall?.[0] as string
    expect(JSON.parse(exported).mappings[0].framing).toEqual({ kind: 'custom', prefixHex: 'cafe' })

    const config = JSON.parse(exported)
    config.mappings.push({ pattern: 'bad.>', messageType: 'x.Y', sourceId: 'src-1', framing: { kind: 'zip' } })
    const file = new File([JSON.stringify(config)], 'config.json')
    result.current.handleImport({ target: { files: [file] } } as unknown as React.ChangeEvent<HTMLInputElement>)

    await waitFor(() => expect(importMappings).toHaveBeenCalled())
    expect(importMappings.mock.lastCall?.[0]).toEqual([
      { pattern: 'orders.>', messageType: 'shop.Order', sourceId: 'src-1', framing: grpcMapping.framing, pinnedFingerprint: 'old' },
    ])
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Import finished: 0 connections imported, 1 mapping added, 1 malformed mapping left out'))
    expect(toast.warning).toHaveBeenCalledTimes(1) // the export says that credentials stay out
  })

  it('finds a source by its name and says which mappings have none here', async () => {
    const importMappings = vi.fn().mockResolvedValue({ created: 2, updated: 0 })
    const { result } = renderHook(() =>
      useConnectionImportExport({ connections: [], mappings: [], createConnection: vi.fn(), importMappings, ...sources }),
    )
    const mapping = (pattern: string, more: object) => ({ pattern, messageType: 'shop.Order', ...more })
    const config = {
      version: 2,
      connections: [],
      mappings: [
        mapping('by.name', { sourceId: 'elsewhere', sourceName: 'shop' }),
        mapping('lost.pin', { sourceId: 'src-1', pinnedFingerprint: 'gone' }),
        mapping('no.source', { sourceId: 'elsewhere', sourceName: 'billing' }),
        mapping('old.file', { sourceId: 'elsewhere' }),
      ],
    }

    result.current.handleImport({
      target: { files: [new File([JSON.stringify(config)], 'config.json')] },
    } as unknown as React.ChangeEvent<HTMLInputElement>)

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Import finished: 0 connections imported, 2 mappings added, 2 mappings left out'))
    expect(importMappings.mock.lastCall?.[0]).toMatchObject([
      { pattern: 'by.name', sourceId: 'src-1' }, { pattern: 'lost.pin', sourceId: 'src-1', pinnedFingerprint: 'gone' },
    ])
    const warnings = toast.warning.mock.calls.map(([text]) => text as string)
    expect(warnings).toEqual([
      expect.stringContaining('2 mappings left out, because the proto source is not here: no.source (billing), old.file.'),
      expect.stringContaining('Pinned to a schema version that is not here: lost.pin.'),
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
      ({ connections }) => useConnectionImportExport({ connections, mappings: [], createConnection, importMappings: vi.fn(), ...sources }),
      { initialProps: { connections: [connection] } },
    )
    await result.current.handleExport()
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
      useConnectionImportExport({ connections: [], mappings: [], createConnection, importMappings: vi.fn(), ...sources }),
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
      useConnectionImportExport({ connections: [], mappings: [], createConnection, importMappings: vi.fn(), ...sources }),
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
