import { useId, useMemo } from 'react'
import { Button, CloseIcon, PlusIcon } from '@/components/ui'
import { useRowKeys } from '@/hooks/useRowKeys'
import { headerNameError } from './headerValidation'

export interface HeaderEntry {
  key: string
  value: string
}

export type KnownHeaders = Record<string, { hint: string; valuePlaceholder?: string }>

interface Props {
  headers: HeaderEntry[]
  onChange: (headers: HeaderEntry[]) => void
  knownHeaders?: KnownHeaders
}

/**
 * Standard JetStream publish headers (datalist + hints) — surfaces dedup /
 * optimistic-concurrency features.
 */
const KNOWN_HEADERS: KnownHeaders = {
  'Nats-Msg-Id': {
    hint: 'Enables de-duplication: messages with the same id within the stream dedup window are dropped. Tip: use {{uuid}}.',
    valuePlaceholder: '{{uuid}}',
  },
  'Nats-Expected-Stream': {
    hint: 'Publish fails unless the subject is bound to this exact stream.',
  },
  'Nats-Expected-Last-Sequence': {
    hint: 'Optimistic concurrency: publish fails unless the stream last sequence matches this value.',
  },
  'Nats-Expected-Last-Subject-Sequence': {
    hint: 'Optimistic concurrency per subject: publish fails unless the last sequence on this subject matches.',
  },
  'Nats-Expected-Last-Msg-Id': {
    hint: 'Publish fails unless the last message\'s Nats-Msg-Id matches this value.',
  },
  'Nats-Rollup': {
    hint: 'Replaces previous messages: "sub" rolls up the subject, "all" rolls up the whole stream (requires allow_rollup).',
    valuePlaceholder: 'sub',
  },
}

const DATALIST_ID = 'nats-standard-headers'

export function HeadersEditor({ headers, onChange, knownHeaders = KNOWN_HEADERS }: Props) {
  const rowKeys = useRowKeys(headers.length)
  const handleAdd = () => {
    rowKeys.registerAdd()
    onChange([...headers, { key: '', value: '' }])
  }
  const handleRemove = (index: number) => {
    rowKeys.registerRemove(index)
    onChange(headers.filter((_, i) => i !== index))
  }
  const update = (index: number, change: Partial<HeaderEntry>) => onChange(headers.map((h, i) => (i === index ? { ...h, ...change } : h)))

  const labelId = useId()
  const repeatedKeys = useMemo(() => {
    const seen = new Map<string, number>()
    for (const h of headers) {
      const k = h.key.trim()
      if (!k) continue
      seen.set(k, (seen.get(k) ?? 0) + 1)
    }
    return new Set([...seen.entries()].filter(([, n]) => n > 1).map(([k]) => k))
  }, [headers])

  return (
    <div role="group" aria-labelledby={labelId}>
      <div className="flex items-center justify-between mb-1">
        <span id={labelId} className="block text-sm font-medium text-gray-700">Headers</span>
        <Button variant="ghost" size="sm" data-repeatable onClick={handleAdd} data-testid="add-header">
          <PlusIcon className="w-4 h-4 mr-1" />
          Add
        </Button>
      </div>
      <datalist id={DATALIST_ID}>
        {Object.keys(knownHeaders).map((k) => (
          <option key={k} value={k} />
        ))}
      </datalist>
      {headers.length > 0 && (
        <div className="space-y-2">
          {headers.map((header, index) => {
            const trimmedKey = header.key.trim()
            const known = knownHeaders[trimmedKey]
            const isRepeated = repeatedKeys.has(trimmedKey)
            const nameError = headerNameError(header)
            const isInvalid = nameError !== null
            return (
              <div key={rowKeys.keys[index]} data-row>
                <div className="flex items-center gap-2">
                  <input
                    value={header.key}
                    onChange={(e) => update(index, { key: e.target.value })}
                    placeholder="Key"
                    aria-label={`Name of header ${index + 1}`}
                    list={DATALIST_ID}
                    aria-invalid={isInvalid}
                    className={`min-w-0 flex-1 rounded-md border px-3 py-2 text-sm focus:ring-1 focus:outline-none ${
                      isInvalid
                        ? 'border-status-error-border bg-status-error-bg focus:border-status-error-border focus:ring-status-error-border'
                        : 'border-border-field focus:border-border-focus focus:ring-border-focus'
                    }`}
                  />
                  <input
                    value={header.value}
                    onChange={(e) => update(index, { value: e.target.value })}
                    placeholder={known?.valuePlaceholder ?? 'Value'}
                    aria-label={`Value of header ${index + 1}`}
                    className="min-w-0 flex-1 rounded-md border border-border-field px-3 py-2 text-sm focus:border-border-focus focus:ring-1 focus:ring-border-focus focus:outline-none"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleRemove(index)}
                    aria-label={`Remove header ${index + 1}`}
                  >
                    <CloseIcon className="w-4 h-4 text-content-muted hover:text-red-500" />
                  </Button>
                </div>
                {isInvalid && (
                  <p className="mt-0.5 text-xs text-status-error-text" data-testid="header-invalid-name">
                    {nameError}
                  </p>
                )}
                {isRepeated && !isInvalid && (
                  <p className="mt-0.5 text-xs text-content-muted" data-testid="header-repeated">
                    This header is sent once with each of its values.
                  </p>
                )}
                {known && !isRepeated && !isInvalid && (
                  <p className="mt-0.5 text-xs text-content-muted" data-testid="header-hint">
                    {known.hint}
                  </p>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
