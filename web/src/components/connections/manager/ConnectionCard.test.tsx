import { describe, it, expect, vi } from 'vitest'
import type { SavedConnection } from '@/api/connections'
import { render, screen } from '@/test/utils'
import { ConnectionCard } from './ConnectionCard'

const tls = { caCert: 'CA', clientCert: 'CERT', hasClientKey: true, skipVerify: false, tlsFirst: false }

function renderCard(settings: SavedConnection['tls']) {
  const connection: SavedConnection = { id: 'c1', name: 'prod', urls: ['tls://prod:4222'], tls: settings, readOnly: false, createdAt: 0, updatedAt: 0 }
  render(
    <ConnectionCard connection={connection} isActive={false} onConnect={vi.fn()} onPing={vi.fn()} onDuplicate={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()} />,
  )
}

describe('ConnectionCard TLS badge', () => {
  it('says mTLS for a certificate with a stored key, which the server never returns', () => {
    renderCard(tls)
    expect(screen.getByText('mTLS')).toBeInTheDocument()
  })

  it('says TLS when no key is stored', () => {
    renderCard({ ...tls, hasClientKey: false })
    expect(screen.getByText('TLS')).toBeInTheDocument()
  })
})
