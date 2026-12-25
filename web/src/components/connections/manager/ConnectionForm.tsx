import { useEffect, useState } from 'react'
import { useRowKeys } from '@/hooks/useRowKeys'
import { pickTextFile } from '@/utils/textFile'
import { CloseIcon, DurationField, EyeIcon, EyeOffIcon, Input, LockClosedIcon, PlusIcon, Toggle } from '@/components/ui'
import type { AuthMethod, LabelColor } from '@/api/connections'
import { LABEL_BADGE_CLASSES, LABEL_COLORS } from '../labelStyles'
import { SecretMovedNote } from './SecretMovedNote'
import { SERVERS_HINT } from './ServerTests'
import {
  AUTH_LABELS,
  DEFAULT_CONNECT_TIMEOUT,
  MAX_CONNECTION_NAME,
  emptyTls,
  serverName,
  withServers,
  type ConnectionErrors,
  type ConnectionFormData,
} from './connectionFormData'
import { LOGIN_SECRET_NAMES, type SecretsToReenter } from './connectionPatch'

interface Props {
  /** Ties the submit button of the page to the form, for Enter in a field to press it. */
  formId: string
  value: ConnectionFormData
  onChange: (value: ConnectionFormData) => void
  onCancel: () => void
  onTest: () => void
  isTesting: boolean
  mode?: 'create' | 'edit'
  errors?: ConnectionErrors | null
  /** The stored secrets to enter again, because the servers in the form are new to them. */
  toReenter?: SecretsToReenter | null
}

const NS_PER_SECOND = 1_000_000_000

const COLOR_NAMES: Record<LabelColor, string> = {
  gray: 'Gray',
  blue: 'Blue',
  green: 'Green',
  amber: 'Amber',
  red: 'Red',
}

/** True when any TLS field carries user input. Drives "is TLS configured?" UX. */
function hasTlsContent(tls: ConnectionFormData['tls']): boolean {
  return (
    tls.caCert !== '' ||
    tls.clientCert !== '' ||
    tls.clientKey !== '' ||
    tls.skipVerify ||
    tls.tlsFirst
  )
}

export function ConnectionForm({
  formId,
  value,
  onChange,
  onCancel,
  onTest,
  isTesting,
  mode = 'create',
  errors,
  toReenter,
}: Props) {
  const [showPassword, setShowPassword] = useState(false)
  const [showToken, setShowToken] = useState(false)
  // TLS section is opt-in: shown only when opened or already configured.
  // "Remove" collapses it and clears TLS state so no discarded fields linger.
  const [tlsOpen, setTlsOpen] = useState(hasTlsContent(value.tls))

  // Parent hydrates value.tls asynchronously after connections load, so the
  // initial useState misses it — open here when it appears; never auto-close.
  useEffect(() => {
    if (hasTlsContent(value.tls)) setTlsOpen(true)
    // Keyed on primitive fields, not object identity — parent recreates the
    // object every keystroke, which would refire this effect forever.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.tls.caCert, value.tls.clientCert, value.tls.clientKey, value.tls.skipVerify, value.tls.tlsFirst])

  /** What an empty field of a secret says: whether the stored one stays. */
  const secretPlaceholder = (isStored: boolean, isMoved: boolean | undefined, empty: string) => {
    if (!isStored) return empty
    return isMoved ? 'Enter it again for the new server' : 'Stored, leave blank to keep'
  }

  const urlKeys = useRowKeys(value.urls.length)
  const update = (patch: Partial<ConnectionFormData>) => onChange({ ...value, ...patch })
  const updateTls = (patch: Partial<ConnectionFormData['tls']>) =>
    onChange({ ...value, tls: { ...value.tls, ...patch } })

  const removeTls = () => {
    onChange({ ...value, tls: { ...emptyTls } })
    setTlsOpen(false)
  }

  return (
    <form
      id={formId}
      noValidate
      onSubmit={(e) => e.preventDefault()}
      className="mb-4 bg-surface-primary rounded-lg border border-border overflow-hidden"
    >
      <div className="px-4 py-3 bg-surface-secondary border-b border-border flex items-center justify-between">
        <h2 className="text-sm font-semibold text-gray-700">{mode === 'edit' ? 'Edit Connection' : 'New Connection'}</h2>
        <button type="button" onClick={onCancel} aria-label="Cancel" className="text-content-muted hover:text-content-secondary">
          <CloseIcon className="w-5 h-5" />
        </button>
      </div>
      <div className="p-4 space-y-4">
        <label className="block">
          <span className="block text-sm font-medium text-gray-700 mb-1">
            Name <span className="text-content-muted font-normal">(the server unless given)</span>
          </span>
          <Input
            type="text"
            aria-label="Name"
            maxLength={MAX_CONNECTION_NAME}
            value={value.name}
            onChange={(e) => update({ name: e.target.value })}
            placeholder={serverName(value.urls) || 'My NATS Server'}
          />
        </label>

        <label className="block">
          <span className="block text-sm font-medium text-gray-700 mb-1">
            Description <span className="text-content-muted font-normal">(optional)</span>
          </span>
          <input
            type="text"
            value={value.description}
            onChange={(e) => update({ description: e.target.value })}
            placeholder="Notes — environment, owner, anything that helps tell servers apart"
            className="w-full px-3 py-2 border border-border-field rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-border-focus focus:border-border-focus"
          />
        </label>

        <fieldset className="border-0 p-0 m-0">
          <legend className="block text-sm font-medium text-gray-700 mb-1">Environment</legend>
          <div className="flex flex-wrap items-end gap-4">
            <label className="block">
              <span className="block text-xs text-content-secondary mb-1">Label</span>
              <input
                type="text"
                value={value.labelText}
                maxLength={16}
                onChange={(e) => update({ labelText: e.target.value })}
                placeholder="PROD"
                className="w-36 px-3 py-2 border border-border-field rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-border-focus"
              />
            </label>
            <div role="radiogroup" aria-label="Label color" className="flex items-center gap-1.5 pb-2">
              {LABEL_COLORS.map((color, index) => (
                <button
                  key={color}
                  type="button"
                  role="radio"
                  aria-checked={value.labelColor === color}
                  aria-label={COLOR_NAMES[color]}
                  tabIndex={value.labelColor === color ? 0 : -1}
                  onClick={() => update({ labelColor: color })}
                  onKeyDown={(event) => {
                    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
                    if (!step) return
                    event.preventDefault()
                    const next = (index + step + LABEL_COLORS.length) % LABEL_COLORS.length
                    update({ labelColor: LABEL_COLORS[next] })
                    const radios = event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]')
                    radios?.[next]?.focus()
                  }}
                  className={`w-6 h-6 rounded-full ${LABEL_BADGE_CLASSES[color]} ${
                    value.labelColor === color ? 'ring-2 ring-offset-2 ring-border-focus' : ''
                  }`}
                />
              ))}
            </div>
            {value.labelText.trim() && (
              <span
                data-testid="label-preview"
                className={`mb-2 rounded px-1.5 py-0.5 text-2xs font-bold uppercase tracking-wide ${LABEL_BADGE_CLASSES[value.labelColor]}`}
              >
                {value.labelText.trim()}
              </span>
            )}
          </div>
          <div className="mt-3 flex items-start gap-3">
            <Toggle checked={value.readOnly} onChange={(readOnly) => update({ readOnly })} label="Read-only" className="mt-0.5" />
            <span className="text-sm">
              <span className="font-medium text-gray-700">Read-only</span>
              <span className="block text-xs text-content-tertiary">
                Natscope refuses every write through this connection: publishing, requests, and creating, changing or deleting
                streams, consumers, messages, KV and objects. AI agents over MCP included.
              </span>
            </span>
          </div>
        </fieldset>

        <fieldset className="border-0 p-0 m-0">
          <legend className="block text-sm font-medium text-gray-700 mb-1">Servers</legend>
          <p className="mb-2 text-xs text-content-tertiary">{SERVERS_HINT}</p>
          {value.urls.map((url, i) => (
            <div key={urlKeys.keys[i]} className="flex gap-2 mb-2 items-start">
              <div className="flex-1 min-w-0">
                <Input
                  type="text"
                  aria-label={`Server URL ${i + 1}`}
                  value={url}
                  onChange={(e) => {
                    const u = [...value.urls]
                    u[i] = e.target.value
                    onChange(withServers(value, u))
                  }}
                  placeholder="nats://localhost:4222"
                  mono
                  error={!!errors?.urls?.[i]}
                  errorMessage={errors?.urls?.[i]}
                />
              </div>
              {value.urls.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    urlKeys.registerRemove(i)
                    onChange(withServers(value, value.urls.filter((_, idx) => idx !== i)))
                  }}
                  aria-label={`Remove server URL ${i + 1}`}
                  className="text-content-muted hover:text-red-500 px-2"
                >
                  <CloseIcon className="w-4 h-4" />
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            data-repeatable
            onClick={() => {
              urlKeys.registerAdd()
              update({ urls: [...value.urls, ''] })
            }}
            className="text-xs text-accent hover:text-accent-text flex items-center gap-1"
          >
            <PlusIcon className="w-3 h-3" />
            Add server
          </button>
        </fieldset>

        <div>
          <span className="block text-sm font-medium text-gray-700 mb-2">Authentication</span>
          <div role="group" aria-label="Authentication" className="flex flex-wrap gap-1 mb-3">
            {(['none', 'userpass', 'token', 'nkey', 'credentials'] as AuthMethod[]).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={value.authMethod === m}
                onClick={() => update({ authMethod: m })}
                className={`px-3 py-1.5 text-xs rounded-md transition-colors ${
                  value.authMethod === m
                    ? 'bg-accent-muted text-accent-text font-medium'
                    : 'bg-surface-tertiary text-content-secondary hover:bg-surface-hover'
                }`}
              >
                {AUTH_LABELS[m]}
              </button>
            ))}
          </div>

          {value.authMethod === 'userpass' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                aria-label="Username"
                value={value.username}
                onChange={(e) => update({ username: e.target.value })}
                placeholder="Username"
                className="w-full px-3 py-2 border border-border-field rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-border-focus"
              />
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  aria-label="Password"
                  value={value.password}
                  onChange={(e) => update({ password: e.target.value })}
                  placeholder={secretPlaceholder(value.secretsSet.password, toReenter?.login, 'Password')}
                  className="w-full px-3 py-2 pr-9 border border-border-field rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-border-focus"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-content-muted hover:text-content-secondary"
                >
                  {showPassword ? <EyeOffIcon className="w-4 h-4" /> : <EyeIcon className="w-4 h-4" />}
                </button>
              </div>
            </div>
          )}
          {value.authMethod === 'token' && (
            <div className="relative">
              <input
                type={showToken ? 'text' : 'password'}
                aria-label="Auth token"
                value={value.token}
                onChange={(e) => update({ token: e.target.value })}
                placeholder={secretPlaceholder(value.secretsSet.token, toReenter?.login, 'Token')}
                className="w-full px-3 py-2 pr-9 border border-border-field rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-border-focus"
              />
              <button
                type="button"
                onClick={() => setShowToken(!showToken)}
                aria-label={showToken ? 'Hide token' : 'Show token'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-content-muted hover:text-content-secondary"
              >
                {showToken ? <EyeOffIcon className="w-4 h-4" /> : <EyeIcon className="w-4 h-4" />}
              </button>
            </div>
          )}
          {value.authMethod === 'nkey' && (
            <div>
              <textarea
                aria-label="NKey seed"
                value={value.nkeySeed}
                onChange={(e) => update({ nkeySeed: e.target.value })}
                placeholder={secretPlaceholder(value.secretsSet.nkeySeed, toReenter?.login, 'Paste NKey seed (SUAM...)')}
                rows={3}
                className="w-full px-3 py-2 border border-border-field rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-border-focus"
              />
              <button
                type="button"
                onClick={() => pickTextFile((v) => update({ nkeySeed: v }))}
                className="text-xs text-accent hover:text-accent-text mt-1"
              >
                Upload .nk file
              </button>
            </div>
          )}
          {value.authMethod === 'credentials' && (
            <div>
              <textarea
                aria-label="Credentials file contents"
                value={value.credentials}
                onChange={(e) => update({ credentials: e.target.value })}
                placeholder={secretPlaceholder(value.secretsSet.credentials, toReenter?.login, 'Paste credentials file content')}
                rows={4}
                className="w-full px-3 py-2 border border-border-field rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-border-focus"
              />
              <button
                type="button"
                onClick={() => pickTextFile((v) => update({ credentials: v }))}
                className="text-xs text-accent hover:text-accent-text mt-1"
              >
                Upload .creds file
              </button>
            </div>
          )}
          {toReenter?.login && value.authMethod !== 'none' && (
            <SecretMovedNote secret={LOGIN_SECRET_NAMES[value.authMethod]} servers={toReenter.servers} />
          )}
          {errors?.auth && (
            <p role="alert" className="mt-1 text-xs text-status-error-text">
              {errors.auth}
            </p>
          )}
        </div>

        {/* TLS — opt-in. Hidden until the user adds it; "Remove" wipes any
            entered fields so closing the section means closing it for real. */}
        {!tlsOpen ? (
          <button
            type="button"
            onClick={() => setTlsOpen(true)}
            className="text-xs text-accent hover:text-accent-text inline-flex items-center gap-1"
          >
            <PlusIcon className="w-3.5 h-3.5" />
            Add TLS configuration
          </button>
        ) : (
          <div className="border border-border rounded-lg overflow-hidden">
            <div className="flex items-center justify-between px-3 py-2 bg-surface-secondary border-b border-border">
              <span className="flex items-center gap-2 text-sm font-medium text-gray-700">
                <LockClosedIcon className="w-4 h-4 text-content-tertiary" />
                TLS
                {(value.tls.caCert || value.tls.clientCert || value.tls.clientKey) && (
                  <span className="text-2xs px-1.5 py-0.5 rounded-full bg-status-success-light text-green-700 font-semibold">
                    configured
                  </span>
                )}
                {value.tls.skipVerify && (
                  <span className="text-2xs px-1.5 py-0.5 rounded-full bg-status-warning-light text-amber-700 font-semibold">
                    skip verify
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={removeTls}
                className="text-xs text-content-tertiary hover:text-status-error-text"
              >
                Remove
              </button>
            </div>
            <div className="p-3 space-y-3">
              <label className="block">
                <span className="block text-xs font-medium text-gray-700 mb-1">CA certificate (PEM)</span>
                <textarea
                  aria-label="CA certificate (PEM)"
                  value={value.tls.caCert}
                  onChange={(e) => updateTls({ caCert: e.target.value })}
                  placeholder="-----BEGIN CERTIFICATE-----"
                  rows={3}
                  className="w-full px-3 py-2 border border-border-field rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-border-focus"
                />
                <button
                  type="button"
                  onClick={() => pickTextFile((v) => updateTls({ caCert: v }))}
                  className="text-xs text-accent hover:text-accent-text mt-1"
                >
                  Upload .pem / .crt
                </button>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="block text-xs font-medium text-gray-700 mb-1">Client certificate</span>
                  <textarea
                    aria-label="Client certificate"
                    value={value.tls.clientCert}
                    onChange={(e) => updateTls({ clientCert: e.target.value })}
                    placeholder="-----BEGIN CERTIFICATE-----"
                    rows={3}
                    className="w-full px-3 py-2 border border-border-field rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-border-focus"
                  />
                  <button
                    type="button"
                    onClick={() => pickTextFile((v) => updateTls({ clientCert: v }))}
                    className="text-xs text-accent hover:text-accent-text mt-1"
                  >
                    Upload .crt
                  </button>
                </label>
                <label className="block">
                  <span className="block text-xs font-medium text-gray-700 mb-1">Client key</span>
                  <textarea
                    aria-label="Client key"
                    value={value.tls.clientKey}
                    onChange={(e) => updateTls({ clientKey: e.target.value })}
                    placeholder={secretPlaceholder(value.secretsSet.clientKey, toReenter?.clientKey, '-----BEGIN PRIVATE KEY-----')}
                    rows={3}
                    className="w-full px-3 py-2 border border-border-field rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-border-focus"
                  />
                  <button
                    type="button"
                    onClick={() => pickTextFile((v) => updateTls({ clientKey: v }))}
                    className="text-xs text-accent hover:text-accent-text mt-1"
                  >
                    Upload .key
                  </button>
                </label>
              </div>

              {toReenter?.clientKey && <SecretMovedNote secret="client key" servers={toReenter.servers} />}

              <p className="text-2xs text-content-tertiary -mt-1">
                Both fields are required together for mTLS — leave blank to use server-only TLS.
              </p>

              <div className="flex flex-col gap-2 pt-1">
                <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={value.tls.skipVerify}
                    onChange={(e) => updateTls({ skipVerify: e.target.checked })}
                    className="rounded border-border-field text-accent focus:ring-border-focus"
                  />
                  <span>
                    <span className="font-medium">Skip certificate verification</span>
                    <span className="text-content-tertiary"> — accept self-signed certs (dev only)</span>
                  </span>
                </label>

                <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={value.tls.tlsFirst}
                    onChange={(e) => updateTls({ tlsFirst: e.target.checked })}
                    className="rounded border-border-field text-accent focus:ring-border-focus"
                  />
                  <span>
                    <span className="font-medium">TLS handshake first</span>
                    <span className="text-content-tertiary"> — required by NATS 2.10+ servers with <code>tls_handshake_first</code></span>
                  </span>
                </label>
              </div>
            </div>
          </div>
        )}

        <label className="block">
          <span className="block text-sm font-medium text-gray-700 mb-1">
            Inbox prefix <span className="text-content-muted font-normal">(optional)</span>
          </span>
          <Input
            type="text"
            aria-label="Inbox prefix"
            value={value.inboxPrefix}
            onChange={(e) => update({ inboxPrefix: e.target.value })}
            placeholder="_INBOX"
            className="font-mono"
            error={!!errors?.inboxPrefix}
            errorMessage={errors?.inboxPrefix}
          />
          <span className="block mt-1 text-2xs text-content-tertiary">
            Set it when your account may only receive replies on a private inbox, such as <code>_INBOX_alice</code>.
            Request / Reply and Services use it for replies.
          </span>
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <span className="block text-sm font-medium text-gray-700 mb-1">
              JetStream domain <span className="text-content-muted font-normal">(optional)</span>
            </span>
            <Input
              type="text"
              aria-label="JetStream domain"
              value={value.jetstreamDomain}
              onChange={(e) => update({ jetstreamDomain: e.target.value })}
              placeholder="hub"
              className="font-mono"
              error={!!errors?.jetstreamDomain}
              errorMessage={errors?.jetstreamDomain}
            />
            <span className="block mt-1 text-2xs text-content-tertiary">
              Manage another JetStream domain than the server&apos;s own, such as the hub from a leaf node.
            </span>
          </label>
          <label className="block">
            <span className="block text-sm font-medium text-gray-700 mb-1">
              JetStream API prefix <span className="text-content-muted font-normal">(optional)</span>
            </span>
            <Input
              type="text"
              aria-label="JetStream API prefix"
              value={value.jetstreamApiPrefix}
              onChange={(e) => update({ jetstreamApiPrefix: e.target.value })}
              placeholder="JS.orders.API"
              className="font-mono"
              error={!!errors?.jetstreamApiPrefix}
              errorMessage={errors?.jetstreamApiPrefix}
            />
            <span className="block mt-1 text-2xs text-content-tertiary">
              For JetStream another account exports to yours under a prefix instead of <code>$JS.API</code>.
            </span>
          </label>
        </div>

        <label className="block sm:w-1/2">
          <span className="block text-sm font-medium text-gray-700 mb-1">Connect timeout</span>
          <DurationField
            aria-label="Connect timeout"
            value={value.connectTimeout}
            onChange={(connectTimeout) => update({ connectTimeout })}
            min={NS_PER_SECOND / 10}
            max={60 * NS_PER_SECOND}
            fallback={DEFAULT_CONNECT_TIMEOUT}
          />
          <span className="block mt-1 text-2xs text-content-tertiary">
            How long to wait for a server, 10s by default. Raise it for a slow tunnel or VPN.
          </span>
        </label>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              if (!isTesting) onTest()
            }}
            disabled={value.urls.filter(Boolean).length === 0}
            aria-disabled={isTesting}
            className="px-4 py-2 text-sm border border-border-strong text-gray-700 rounded-lg hover:bg-surface-secondary disabled:opacity-50 aria-disabled:opacity-50 transition-colors flex items-center gap-2"
          >
            {isTesting && (
              <svg className="animate-spin h-3.5 w-3.5" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                />
              </svg>
            )}
            Test
          </button>
        </div>
      </div>
    </form>
  )
}
