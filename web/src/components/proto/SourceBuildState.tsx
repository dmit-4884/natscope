import type { CompileOutcome, ProtoSource } from '@/api/protoSources'
import { Spinner } from '@/components/ui'
import { formatDateTime } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import { CompileDiagnosticsList } from './CompileDiagnosticsList'

interface Props {
  source: ProtoSource
  /** What a running build does, such as `Compiling…`. */
  busyText: string
  /** A build this page asked for has not answered yet. */
  isBusy: boolean
  /** What came of the build this page asked for last. */
  outcome: CompileOutcome | null
}

/** Whether the schema of a source is being built, and how the last build went, whoever asked for it. */
export function SourceBuildState({ source, busyText, isBusy, outcome }: Props) {
  if (isBusy || source.building) {
    return (
      <div role="status" className="flex items-center gap-2 text-xs text-content-secondary py-2 px-3 bg-accent-light rounded-md">
        <Spinner size="sm" />
        <span>{busyText}</span>
      </div>
    )
  }

  const last = source.lastCompile
  const diagnostics = last?.diagnostics ?? []
  // The reason of a failed compile may be the text of its first error.
  const isListed = diagnostics.some((d) => d.severity === 'error' && last?.error?.includes(d.message))
  return (
    <>
      {last && !last.ok && (
        <div role="alert" className="text-xs p-2 rounded bg-status-error-bg text-red-700 space-y-0.5" data-testid="build-failed">
          <p>
            <span className="font-semibold">The last build failed</span>, {formatDateTime(last.at)}
            {last.error && !isListed && `: ${last.error}`}
          </p>
          {source.activeSchema && <p>The schema from before keeps decoding.</p>}
        </div>
      )}
      {last?.ok && outcome?.valid && (
        <div role="status" className="text-xs text-status-success-text p-2 bg-status-success-bg rounded" data-testid="build-ok">
          Compiled {plural(outcome.messageTypes, 'message type')}
        </div>
      )}
      {diagnostics.length > 0 && <CompileDiagnosticsList diagnostics={diagnostics} compact />}
    </>
  )
}
