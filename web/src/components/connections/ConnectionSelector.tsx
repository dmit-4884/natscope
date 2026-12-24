import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { toast } from '@/utils/toast'
import { describeFailure, getErrorMessage, isOutcomeUnknown, stripErrorCodePrefix } from '@/api/errors'
import { useRowKeys } from '@/hooks/useRowKeys'
import type { AuthMethod, ServerTestResult } from '@/api/connections'
import {
  AuthConfig,
  forgetLastConnection,
  lastConnectionId,
  parseServerUrls,
  toApiAuthConfig,
  useConnections,
  useCreateConnection,
  useTestConnection,
} from '@/contexts/connection'
import { CloseIcon, EyeIcon, EyeOffIcon, Input, LogoIcon, PlusIcon, SubmitButton } from '@/components/ui'
import { MainContent } from '@/components/common/MainContent'
import { connectionPaths, settingsPaths } from '@/utils/paths'
import { pickTextFile } from '@/utils/textFile'
import { SavedConnectionList } from './SavedConnectionList'
import { AUTH_LABELS } from './manager/connectionFormData'
import { SERVERS_HINT, ServerTests } from './manager/ServerTests'

export default function ConnectionSelector() {
  const navigate = useNavigate()
  /** The user disconnected to pick another connection, so the last one does not open by itself. */
  const choosing = (useLocation().state as { choosing?: boolean } | null)?.choosing === true
  useEffect(() => {
    if (choosing) forgetLastConnection()
  }, [choosing])
  const lastId = lastConnectionId()
  const { data: savedConnections, isPending: loadingConnections } = useConnections()
  const createConnectionMutation = useCreateConnection({ silent: true })
  const testConnectionMutation = useTestConnection({ silent: true })

  const [showNewForm, setShowNewForm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** The last try to connect found no NATS behind the addresses. */
  const [unreachable, setUnreachable] = useState(false)
  const [testedServers, setTestedServers] = useState<ServerTestResult[]>([])

  // New connection form state
  const [newName, setNewName] = useState('')
  const [nameError, setNameError] = useState<string | undefined>(undefined)
  const [newUrls, setNewUrls] = useState([''])
  const [urlErrors, setUrlErrors] = useState<(string | undefined)[]>([])
  const urlKeys = useRowKeys(newUrls.length)
  const [authMethod, setAuthMethod] = useState<AuthMethod>('none')
  const [newUsername, setNewUsername] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newToken, setNewToken] = useState('')
  const [newNkeySeed, setNewNkeySeed] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showToken, setShowToken] = useState(false)
  const [newCredentials, setNewCredentials] = useState('')

  const buildAuthConfig = (): AuthConfig | undefined => {
    switch (authMethod) {
      case 'userpass':
        if (!newUsername && !newPassword) return undefined
        return AuthConfig.fromTrusted({ method: 'userpass', username: newUsername || undefined, password: newPassword || undefined })
      case 'token':
        if (!newToken) return undefined
        return AuthConfig.fromTrusted({ method: 'token', token: newToken })
      case 'nkey':
        if (!newNkeySeed) return undefined
        return AuthConfig.fromTrusted({ method: 'nkey', nkeySeed: newNkeySeed })
      case 'credentials':
        if (!newCredentials) return undefined
        return AuthConfig.fromTrusted({ method: 'credentials', credentials: newCredentials })
      default:
        return undefined
    }
  }

  const checkUrls = () => {
    const servers = parseServerUrls(newUrls)
    setUrlErrors(servers.errors)
    return servers
  }

  /** Tells whether NATS takes the connection as typed, and shows why not. */
  const checkConnection = async (urls: string[]) => {
    const result = await testConnectionMutation.mutateAsync({ urls, auth: toApiAuthConfig(buildAuthConfig()) })
    setTestedServers(result.servers)
    if (!result.success) setError(result.error ? stripErrorCodePrefix(result.error) : 'Connection failed')
    return result
  }

  const handleTestConnection = async () => {
    setError(null)
    setUnreachable(false)
    const { urls, valid } = checkUrls()
    if (!valid) return
    try {
      const result = await checkConnection(urls)
      if (result.success) {
        toast.success(`Connected to ${result.serverName || result.connectedUrl} (v${result.serverVersion}, RTT: ${result.rttMs}ms${result.jetstreamEnabled ? ', JetStream' : ''})`)
      }
    } catch (err) {
      setError(getErrorMessage(err) || 'Test failed')
    }
  }

  const validateName = (): boolean => {
    const blankButTyped = newName !== '' && newName.trim() === ''
    setNameError(blankButTyped ? 'Name is required' : undefined)
    return !blankButTyped
  }

  /** Like a saved connection, a new one opens once NATS answers; `anyway` saves it for a server that is down now. */
  const handleNewConnection = async (anyway: boolean) => {
    setError(null)
    setUnreachable(false)
    const nameOk = validateName()
    const { urls, valid } = checkUrls()
    if (!valid || !nameOk) return
    try {
      if (!anyway && !(await checkConnection(urls)).success) {
        setUnreachable(true)
        return
      }
      const savedConnection = await createConnectionMutation.mutateAsync({
        name: newName.trim() || urls[0],
        urls,
        auth: toApiAuthConfig(buildAuthConfig()),
      })

      navigate(connectionPaths(savedConnection.id).streams)
    } catch (err) {
      setError(isOutcomeUnknown(err) ? describeFailure('save the connection', err) : getErrorMessage(err))
    }
  }

  const handleAddUrl = () => {
    urlKeys.registerAdd()
    setNewUrls([...newUrls, ''])
  }
  const handleRemoveUrl = (index: number) => {
    urlKeys.registerRemove(index)
    setNewUrls(newUrls.filter((_, i) => i !== index))
  }
  const handleUrlChange = (index: number, value: string) => {
    const updated = [...newUrls]
    updated[index] = value
    setNewUrls(updated)
  }

  if (!choosing && lastId !== null) {
    if (loadingConnections) return null
    // Replaced, so Back leaves the application instead of landing here and being sent on again.
    if (savedConnections?.some((c) => c.id === lastId)) return <Navigate to={connectionPaths(lastId).streams} replace />
  }

  return (
    <MainContent className="overflow-y-auto bg-surface-secondary">
      {/* Auto margins center the column and, unlike centered alignment, keep its top in reach once it is taller than the window. */}
      <div className="m-auto max-w-lg w-full p-4">
        {/* Header */}
        <div className="text-center mb-8">
          <LogoIcon className="mx-auto w-16 h-16 text-accent mb-4" />
          <h1 className="text-2xl font-bold text-content-primary">Natscope</h1>
          <p className="mt-2 text-sm text-content-tertiary">Connect to your NATS server to get started</p>
        </div>

        {!showNewForm ? (
          <>
            <SavedConnectionList pageOf={(id) => connectionPaths(id).streams} />

            <button
              type="button"
              onClick={() => setShowNewForm(true)}
              className="w-full px-4 py-3 bg-accent hover:bg-accent-hover text-content-inverse font-medium rounded-lg flex items-center justify-center gap-2 transition-colors"
            >
              <PlusIcon className="w-5 h-5" />
              New Connection
            </button>
            <p className="mt-4 text-center text-sm text-content-tertiary">
              <Link to={settingsPaths.root} className="text-accent hover:text-accent-text">
                Open settings
              </Link>{' '}
              to import a workspace or set up proto files.
            </p>
          </>
        ) : (
          /* New Connection Form */
          <div className="bg-surface-primary rounded-lg shadow-sm border border-border overflow-hidden">
            <div className="px-4 py-3 bg-surface-secondary border-b border-border flex items-center justify-between">
              <h2 className="text-sm font-semibold text-gray-700">New Connection</h2>
              <button
                type="button"
                onClick={() => setShowNewForm(false)}
                aria-label="Cancel"
                className="text-content-muted hover:text-content-secondary"
              >
                <CloseIcon className="w-5 h-5" />
              </button>
            </div>
            <form className="p-4 space-y-4" noValidate onSubmit={(e) => e.preventDefault()}>
              {error && (
                <div role="alert" className="px-3 py-2 bg-status-error-bg border border-red-200 rounded-lg text-status-error-text text-sm break-words">
                  {error}
                  {unreachable && (
                    <div className="mt-2">
                      <SubmitButton variant="secondary" size="sm" onSubmit={() => handleNewConnection(true)}>
                        Save and open it anyway
                      </SubmitButton>
                    </div>
                  )}
                </div>
              )}

              {/* Name */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1" htmlFor="new-connection-name">Name</label>
                <Input
                  id="new-connection-name"
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="My NATS Server"
                  error={!!nameError}
                  errorMessage={nameError}
                />
              </div>

              {/* Servers */}
              <div>
                <span className="block text-sm font-medium text-gray-700 mb-1">Servers</span>
                <p className="mb-2 text-xs text-content-tertiary">{SERVERS_HINT}</p>
                {newUrls.map((url, i) => (
                  <div key={urlKeys.keys[i]} className="flex gap-2 mb-2 items-start">
                    <div className="flex-1 min-w-0">
                      <Input
                        type="text"
                        aria-label={`Server URL ${i + 1}`}
                        value={url}
                        onChange={(e) => handleUrlChange(i, e.target.value)}
                        placeholder="nats://localhost:4222"
                        mono
                        error={!!urlErrors[i]}
                        errorMessage={urlErrors[i]}
                      />
                    </div>
                    {newUrls.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveUrl(i)}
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
                  onClick={handleAddUrl}
                  className="text-xs text-accent hover:text-accent-text flex items-center gap-1"
                >
                  <PlusIcon className="w-3 h-3" />
                  Add server
                </button>
              </div>

              {/* Auth Method */}
              <div>
                <span className="block text-sm font-medium text-gray-700 mb-2">Authentication</span>
                <div role="group" aria-label="Authentication" className="flex flex-wrap gap-1 mb-3">
                  {(['none', 'userpass', 'token', 'nkey', 'credentials'] as AuthMethod[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={authMethod === m}
                      onClick={() => setAuthMethod(m)}
                      className={`px-3 py-1.5 text-xs rounded-md transition-colors ${
                        authMethod === m
                          ? 'bg-accent-muted text-accent-text font-medium'
                          : 'bg-surface-tertiary text-content-secondary hover:bg-surface-hover'
                      }`}
                    >
                      {AUTH_LABELS[m]}
                    </button>
                  ))}
                </div>

                {authMethod === 'userpass' && (
                  <div className="grid grid-cols-2 gap-3">
                    <input type="text" aria-label="Username" value={newUsername} onChange={(e) => setNewUsername(e.target.value)}
                      placeholder="Username" className="w-full px-3 py-2 border border-border-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-border-focus" />
                    <div className="relative">
                      <input type={showPassword ? 'text' : 'password'} aria-label="Password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Password" className="w-full px-3 py-2 pr-9 border border-border-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-border-focus" />
                      <button type="button" onClick={() => setShowPassword(!showPassword)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-content-muted hover:text-content-secondary">
                        {showPassword ? (
                          <EyeOffIcon className="w-4 h-4" />
                        ) : (
                          <EyeIcon className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {authMethod === 'token' && (
                  <div className="relative">
                    <input type={showToken ? 'text' : 'password'} aria-label="Auth token" value={newToken} onChange={(e) => setNewToken(e.target.value)}
                      placeholder="Token" className="w-full px-3 py-2 pr-9 border border-border-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-border-focus" />
                    <button type="button" onClick={() => setShowToken(!showToken)}
                      aria-label={showToken ? 'Hide token' : 'Show token'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-content-muted hover:text-content-secondary">
                      {showToken ? (
                        <EyeOffIcon className="w-4 h-4" />
                      ) : (
                        <EyeIcon className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                )}

                {authMethod === 'nkey' && (
                  <div>
                    <textarea aria-label="NKey seed" value={newNkeySeed} onChange={(e) => setNewNkeySeed(e.target.value)}
                      placeholder="Paste NKey seed (SUAM...)" rows={3}
                      className="w-full px-3 py-2 border border-border-strong rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-border-focus" />
                    <button type="button" onClick={() => pickTextFile(setNewNkeySeed)}
                      className="text-xs text-accent hover:text-accent-text mt-1">Upload .nk file</button>
                  </div>
                )}

                {authMethod === 'credentials' && (
                  <div>
                    <textarea aria-label="Credentials file contents" value={newCredentials} onChange={(e) => setNewCredentials(e.target.value)}
                      placeholder="Paste credentials file content" rows={4}
                      className="w-full px-3 py-2 border border-border-strong rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-border-focus" />
                    <button type="button" onClick={() => pickTextFile(setNewCredentials)}
                      className="text-xs text-accent hover:text-accent-text mt-1">Upload .creds file</button>
                  </div>
                )}
              </div>

              {testedServers.length > 1 && <ServerTests servers={testedServers} />}

              {/* Actions */}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleTestConnection}
                  disabled={testConnectionMutation.isPending || newUrls.filter(Boolean).length === 0}
                  className="flex-1 px-4 py-2.5 border border-border-strong text-gray-700 font-medium rounded-lg hover:bg-surface-secondary disabled:opacity-50 transition-colors flex items-center justify-center gap-2 text-sm"
                >
                  {testConnectionMutation.isPending ? (
                    <svg className="animate-spin h-4 w-4" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                    </svg>
                  ) : null}
                  Test
                </button>
                <SubmitButton type="submit" onSubmit={() => handleNewConnection(false)} size="lg" className="flex-1 rounded-lg text-sm">
                  Connect
                </SubmitButton>
              </div>
            </form>
          </div>
        )}
      </div>
    </MainContent>
  )
}
