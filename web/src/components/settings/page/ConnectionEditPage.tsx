import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Alert, Button, FieldErrors, fixFieldsFirst, QueryErrorState, Spinner, SubmitButton, WarningIcon } from '@/components/ui'
import { PageFrame } from '@/components/common/PageFrame'
import Tooltip from '@/components/common/Tooltip'
import { useUnsavedChanges } from '@/components/common/unsavedChanges'
import { formatBytes, formatDateTime } from '@/utils/formatters'
import { toast } from '@/utils/toast'
import { describeFailure, getErrorMessage, isOutcomeUnknown, stripErrorCodePrefix } from '@/api/errors'
import {
  connectionMoved,
  leadsElsewhere,
  useConnections,
  useCreateConnection,
  useUpdateConnection,
  useTestConnection,
  useSettingsPaths,
} from '@/contexts/connection'
import { ConnectionForm } from '@/components/connections/manager/ConnectionForm'
import { ConnectionChecks } from '@/components/connections/manager/ConnectionChecks'
import { ServerTests } from '@/components/connections/manager/ServerTests'
import {
  blankConnection,
  connectionErrors,
  formFromConnection,
  type ConnectionErrors,
  type ConnectionFormData,
} from '@/components/connections/manager/connectionFormData'
import { connectionPatch, connectionTest, newConnection, reenterReason, secretsToReenter } from '@/components/connections/manager/connectionPatch'
import { connectionChecks, type TestConnectionResponse } from '@/api/connections'
import { CHOOSE_CONNECTION, connectionPaths, HOME_PATH, type OPEN_WHEN_SAVED } from '@/utils/paths'

interface Props {
  mode: 'create' | 'edit'
}

const FORM_ID = 'connection-form'

/** Full-page editor for a saved NATS connection. */
export default function ConnectionEditPage({ mode }: Props) {
  const navigate = useNavigate()
  const settingsPaths = useSettingsPaths()
  const queryClient = useQueryClient()
  const { id } = useParams<{ id: string }>()

  const isEdit = mode === 'edit'
  /** Came from the start screen, where the user wants to get to the streams of the new connection. */
  const cameToConnect = (useLocation().state as Partial<typeof OPEN_WHEN_SAVED> | null)?.opens === true
  const opens = !isEdit && cameToConnect
  const { data: connections, isLoading: connectionsLoading, error: connectionsError, refetch: refetchConnections } = useConnections()
  const existing = useMemo(
    () => (isEdit && id ? connections?.find((c) => c.id === id) : undefined),
    [isEdit, id, connections],
  )

  const loadFailed = isEdit && !connections && !connectionsLoading && !!connectionsError
  const isHydrating = isEdit && !connections && !loadFailed
  const notFound = isEdit && !!connections && !existing

  const [form, setForm] = useState<ConnectionFormData>(blankConnection)
  const [error, setError] = useState<string | null>(null)
  /** The new connection found no NATS behind its servers. */
  const [isUnreachable, setIsUnreachable] = useState(false)
  const [errors, setErrors] = useState<ConnectionErrors | null>(null)
  const [wrongFields, setWrongFields] = useState<string[]>([])
  /** Counts the tries that found something to correct in the form. */
  const [refusals, setRefusals] = useState(0)
  const page = useRef<HTMLDivElement>(null)
  /** The outcome of the last test with the form it was of. */
  const [test, setTest] = useState<{ form: string; result: TestConnectionResponse } | null>(null)
  /** The form as it was loaded, to tell the edits of the user. */
  const [snapshot, setSnapshot] = useState<ConnectionFormData>(blankConnection)
  const lastHydratedFor = useRef<string | null>(null)

  const createMutation = useCreateConnection({ silent: true })
  const updateMutation = useUpdateConnection({ silent: true })
  const testMutation = useTestConnection({ silent: true })

  // Wait for connections to arrive (cache can be empty on a deep-link refresh),
  // then hydrate once per id so a later refetch doesn't clobber the user's edits.
  useEffect(() => {
    if (!isEdit) {
      lastHydratedFor.current = null
      return
    }
    if (!existing) return
    if (lastHydratedFor.current === existing.id) return
    const next = formFromConnection(existing)
    setForm(next)
    setSnapshot(next)
    lastHydratedFor.current = existing.id
  }, [isEdit, existing])

  // The buttons stay in view at the bottom while what they complain about may be scrolled away.
  useEffect(() => {
    if (error === null && refusals === 0) return
    const wrong = page.current?.querySelector<HTMLElement>('[data-page-error], [aria-invalid="true"], [role="alert"]')
    wrong?.scrollIntoView({ block: 'center' })
    if (wrong?.matches('input, textarea')) wrong.focus({ preventScroll: true })
  }, [error, refusals])

  // Any divergence from the snapshot counts as "dirty". Cheap deep-equal via
  // JSON — the form tree is small (no Date / Map fields) and stable in shape.
  const isDirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(snapshot), [form, snapshot])
  const release = useUnsavedChanges(isDirty)

  const toReenter = useMemo(() => secretsToReenter(form, snapshot, existing), [form, snapshot, existing])
  const saveBlocked = toReenter && reenterReason(toReenter, form.authMethod)

  const isTestStale = test !== null && test.form !== JSON.stringify(form)

  /** Whether the form can be sent; shows what has to be corrected. */
  const check = (): boolean => {
    setIsUnreachable(false)
    const found = connectionErrors(form)
    setErrors(found)
    const blocked = fixFieldsFirst(wrongFields)
    setError(blocked ?? null)
    setRefusals((count) => (found || blocked ? count + 1 : count))
    return !found && !blocked
  }

  const runTest = async (): Promise<TestConnectionResponse> => {
    const result = await testMutation.mutateAsync(connectionTest(form, existing))
    setTest({ form: JSON.stringify(form), result })
    return result
  }

  const handleTest = async () => {
    if (!check()) return
    try {
      await runTest()
    } catch (err) {
      setError(getErrorMessage(err) || 'Test failed')
      setTest(null)
    }
  }

  const leave = () => (opens ? navigate(HOME_PATH, { state: CHOOSE_CONNECTION }) : navigate(settingsPaths.connections))

  /** Like a saved connection, a new one opens once NATS answers; `anyway` saves it for a server that is down now. */
  const handleSave = async (anyway: boolean) => {
    if (!check()) return
    try {
      if (isEdit && id) {
        await updateMutation.mutateAsync({ id, connection: connectionPatch(form, snapshot, existing?.connection) })
        if (leadsElsewhere(connectionTest(snapshot, existing), connectionTest(form, existing))) connectionMoved(queryClient, id)
        toast.success('Connection updated')
      } else {
        const tested = opens && !anyway ? await runTest() : null
        if (tested && !tested.success) {
          setError(tested.error ? stripErrorCodePrefix(tested.error) : 'Connection failed')
          setIsUnreachable(true)
          return
        }
        const created = await createMutation.mutateAsync(newConnection(form))
        if (opens) {
          release()
          navigate(connectionPaths(created.id).streams)
          return
        }
        toast.success('Connection saved')
      }
      release()
      leave()
    } catch (err) {
      setError(isOutcomeUnknown(err) ? describeFailure('save the connection', err) : getErrorMessage(err))
    }
  }

  const isSaving = createMutation.isPending || updateMutation.isPending
  const result = test?.result

  if (isHydrating) {
    return (
      <div className="flex-1 flex items-center justify-center bg-surface-secondary">
        <div className="flex flex-col items-center gap-3 text-content-tertiary">
          <Spinner size="lg" />
          <p className="text-sm">Loading connection…</p>
        </div>
      </div>
    )
  }

  if (loadFailed) {
    return (
      <div className="flex-1 flex items-center justify-center bg-surface-secondary">
        <QueryErrorState error={connectionsError} title="Failed to load the connection" onRetry={() => void refetchConnections()} />
      </div>
    )
  }

  if (notFound) {
    return (
      <div className="flex-1 flex items-center justify-center bg-surface-secondary">
        <div className="flex flex-col items-center gap-3 text-content-tertiary max-w-md text-center px-6">
          <WarningIcon className="w-10 h-10 text-gray-300" />
          <p className="text-sm font-medium text-content-primary">Connection not found</p>
          <p className="text-xs">It may have been deleted. Return to the list to pick another.</p>
          <Link
            to={settingsPaths.connections}
            className="text-sm text-accent hover:text-accent-text"
          >
            Back to connections
          </Link>
        </div>
      </div>
    )
  }

  return (
    <PageFrame
      header={
        <div className="flex items-center gap-3 px-4 sm:px-6 lg:px-8 py-4 border-b border-border bg-surface-primary">
          <button
            type="button"
            onClick={leave}
            className="text-sm text-content-tertiary hover:text-gray-700 inline-flex items-center gap-1"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Back
          </button>
          <div className="h-5 w-px bg-surface-hover" />
          <h1 className="text-base font-semibold text-content-primary">
            {isEdit ? 'Edit Connection' : 'New Connection'}
          </h1>
          {isDirty && (
            <span className="text-2xs px-1.5 py-0.5 rounded-full bg-status-warning-light text-amber-700 font-medium">
              unsaved changes
            </span>
          )}
        </div>
      }
      bodyProps={{ className: 'bg-surface-secondary' }}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {saveBlocked && <p className="mr-2 text-xs text-status-warning-text">{saveBlocked}</p>}
          <Button variant="secondary" onClick={leave}>
            Cancel
          </Button>
          <Tooltip content={isEdit && !isDirty ? 'No changes to save' : ''}>
            <SubmitButton type="submit" form={FORM_ID} onSubmit={() => handleSave(false)} loading={isSaving} disabled={(isEdit && !isDirty) || !!saveBlocked}>
              {isEdit ? 'Save changes' : opens ? 'Connect' : 'Create connection'}
            </SubmitButton>
          </Tooltip>
        </div>
      }
    >
      <div ref={page} className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-6">
        <div>
          {error && (
            <div className="mb-4" data-page-error>
              <Alert variant="error">
                {error}
                {isUnreachable && (
                  <div className="mt-2">
                    <SubmitButton variant="secondary" size="sm" onSubmit={() => handleSave(true)}>
                      Save and open it anyway
                    </SubmitButton>
                  </div>
                )}
              </Alert>
            </div>
          )}
          {existing?.secretsMissing && (
            <Alert variant="error" className="mb-4">
              The credentials of this connection are not in the secret vault any more. Enter them again to connect.
            </Alert>
          )}
          <FieldErrors onChange={setWrongFields}>
            <ConnectionForm
              formId={FORM_ID}
              value={form}
              onChange={setForm}
              onCancel={leave}
              onTest={handleTest}
              isTesting={testMutation.isPending}
              mode={mode}
              errors={errors}
              toReenter={toReenter}
            />
          </FieldErrors>
        </div>

        {/* Beside the form it stays in view, as Test is at the end of a form longer than the window. */}
        <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
          <div className="bg-surface-primary border border-border rounded-lg p-4">
            <h3 className="text-sm font-semibold text-content-primary mb-2">Probe</h3>
            <p className="text-xs text-content-tertiary mb-3">
              <span className="font-medium">Test</span> connects with what the form holds and saves nothing. The result comes straight from
              the server.
            </p>
            {!result && (
              <p className="text-xs text-content-muted">No probe yet.</p>
            )}
            {isTestStale && (
              <div className="mb-2 flex items-start gap-2 px-2 py-1.5 bg-status-warning-bg border border-amber-200 rounded text-2xs text-amber-800">
                <WarningIcon className="w-3.5 h-3.5 mt-px shrink-0" />
                <span>Form changed since last test — re-run Test to verify.</span>
              </div>
            )}
            {result && result.servers.length > 1 && (
              <div className="mb-3 pb-3 border-b border-gray-100">
                <ServerTests servers={result.servers} />
              </div>
            )}
            {result && connectionChecks(result).length > 0 && (
              <div className="mb-3 pb-3 border-b border-gray-100">
                <ConnectionChecks checks={connectionChecks(result)} />
              </div>
            )}
            {result?.success && (
              <ul className="text-xs space-y-1.5">
                <li className="flex justify-between gap-2">
                  <span className="text-content-tertiary">Status</span>
                  <span className="font-medium text-emerald-700">Success</span>
                </li>
                {result.connectedUrl && (
                  <li className="flex justify-between gap-2">
                    <span className="text-content-tertiary">Connected URL</span>
                    <span className="font-mono truncate">{result.connectedUrl}</span>
                  </li>
                )}
                {result.serverVersion && (
                  <li className="flex justify-between gap-2">
                    <span className="text-content-tertiary">Server version</span>
                    <span className="font-mono">v{result.serverVersion}</span>
                  </li>
                )}
                {result.serverName && (
                  <li className="flex justify-between gap-2">
                    <span className="text-content-tertiary">Server name</span>
                    <span className="font-mono truncate">{result.serverName}</span>
                  </li>
                )}
                {result.clusterName && (
                  <li className="flex justify-between gap-2">
                    <span className="text-content-tertiary">Cluster</span>
                    <span className="font-mono truncate">{result.clusterName}</span>
                  </li>
                )}
                {result.rttMs !== undefined && (
                  <li className="flex justify-between gap-2">
                    <span className="text-content-tertiary">RTT</span>
                    <span className="font-mono">{Number(result.rttMs)} ms</span>
                  </li>
                )}
                <li className="flex justify-between gap-2">
                  <span className="text-content-tertiary">JetStream</span>
                  <span className="font-mono">{result.jetstreamEnabled ? 'enabled' : 'no'}</span>
                </li>
                {result.maxPayload !== undefined && Number(result.maxPayload) > 0 && (
                  <li className="flex justify-between gap-2">
                    <span className="text-content-tertiary">Max payload</span>
                    <span className="font-mono">{formatBytes(Number(result.maxPayload))}</span>
                  </li>
                )}
                {result.discoveredServers && result.discoveredServers.length > 0 && (
                  <li className="pt-1 border-t border-gray-100 mt-1">
                    <div className="text-content-tertiary mb-1">Discovered ({result.discoveredServers.length})</div>
                    <ul className="space-y-0.5 font-mono text-2xs text-content-secondary">
                      {result.discoveredServers.map((u) => (
                        <li key={u} className="truncate">{u}</li>
                      ))}
                    </ul>
                  </li>
                )}
              </ul>
            )}
            {result && !result.success && (
              <div className="text-xs text-rose-700 break-words">
                <span className="font-medium">Failed:</span> {result.error ? stripErrorCodePrefix(result.error) : 'unknown error'}
              </div>
            )}
            {isEdit && existing?.meta && (
              <p className="mt-3 pt-3 border-t border-gray-100 text-2xs text-content-tertiary">
                Last persisted probe: {formatDateTime(existing.meta.lastTestedAt)}
              </p>
            )}
          </div>

          <div className="bg-accent-light border border-blue-100 rounded-lg p-4 text-xs text-blue-900 space-y-1">
            <p className="font-medium">Storage</p>
            <p>Saved to the local database.</p>
            <p>Secrets go to the OS keychain or an encrypted file vault, never the database.</p>
          </div>
        </aside>
      </div>
    </PageFrame>
  )
}
