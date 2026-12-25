import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Button, Input, Modal, Spinner } from '@/components/ui'
import ErrorAlert from '@/components/ui/ErrorAlert'
import type { TypeCandidate } from '@/api/decode'
import { getErrorMessage } from '@/api/errors'
import { subjectPattern } from '@/shared/domain/subjectMatch'
import { FRAMING_LABELS } from '@/components/mappings/framingLabels'
import { useSettingsPaths } from '@/contexts/connection'
import { useProtoSources, useTypeCandidates } from '@/contexts/proto'
import { validateSubject } from '../streams/config/streamConfigUtils'

interface Props {
  dataBase64: string
  subject: string
  saving: boolean
  onClose: () => void
  onUse: (candidate: TypeCandidate) => void
  onSave: (candidate: TypeCandidate, pattern: string) => void
}

const FIT_VARIANT = (c: TypeCandidate) => (c.unknownBytes === 0 && c.score >= 90 ? 'success' : c.score >= 60 ? 'warning' : 'default')

/** Enough to tell whether the type fits; all of a large message would freeze the page. */
const PREVIEW_CHARS = 20_000

function previewOf(decoded: unknown): string {
  const text = JSON.stringify(decoded, null, 2)
  return text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}\n…` : text
}

export function DetectTypeDialog({ dataBase64, subject, saving, onClose, onUse, onSave }: Props) {
  const [pattern, setPattern] = useState(() => subjectPattern(subject))
  const [picked, setPicked] = useState(0)
  const { data: candidates, isLoading, error } = useTypeCandidates(dataBase64, true)
  const { data: knownSources } = useProtoSources()
  const sources = useMemo(() => knownSources ?? [], [knownSources])
  const settings = useSettingsPaths()
  const patternError = validateSubject(pattern)
  /** Why there is nothing to try the payload with. */
  const missing = !knownSources
    ? null
    : sources.length === 0
      ? 'Natscope has no proto source yet, so there is no message type to try.'
      : sources.every((source) => !source.enabled)
        ? 'Every proto source is turned off, so there is no message type to try.'
        : null
  const sourceNames = useMemo(() => new Map(sources.map((s) => [s.id, s.name])), [sources])
  const selected = candidates?.[picked]

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Detect message type"
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="secondary"
            disabled={!selected}
            onClick={() => selected && onUse(selected)}
            data-testid="detect-use"
          >
            Decode as this type
          </Button>
          <Button
            disabled={!selected || pattern.trim() === '' || !!patternError}
            loading={saving}
            onClick={() => selected && onSave(selected, pattern.trim())}
            data-testid="detect-save"
          >
            Save as mapping
          </Button>
        </>
      }
    >
      <Modal.Body>
        <div className="space-y-4">
          {missing ? (
            <div className="text-sm text-content-secondary" data-testid="detect-no-sources">
              <p className="font-medium text-content-primary">{missing}</p>
              <p className="mt-1">
                Go to{' '}
                <Link to={settings.protoSources} className="font-medium text-accent hover:text-accent-text">
                  Settings, Proto Files
                </Link>{' '}
                to {sources.length === 0 ? 'add the one that defines this message' : 'turn one on'}, or read the raw fields in the Wire tab.
              </p>
            </div>
          ) : (
            <p className="text-sm text-content-secondary">
              Natscope decoded this payload as every message type of your enabled proto sources. The best fit comes first.
            </p>
          )}

          {isLoading && (
            <div className="flex items-center gap-2 text-sm text-content-tertiary">
              <Spinner size="sm" />
              Trying every message type…
            </div>
          )}
          {error && <ErrorAlert message={getErrorMessage(error)} />}
          {candidates?.length === 0 && !missing && (
            <div className="text-sm text-content-secondary" data-testid="detect-empty">
              <p className="font-medium text-content-primary">No message type fits this payload.</p>
              <p className="mt-1">
                Enable the proto source that defines it, or read the raw fields in the Wire tab.
              </p>
            </div>
          )}

          {candidates && candidates.length > 0 && (
            <>
              <fieldset className="space-y-1" data-testid="type-candidates">
                <legend className="sr-only">Message type</legend>
                {candidates.map((c, i) => (
                  <label
                    key={`${c.sourceId}/${c.messageType}/${c.framing?.kind ?? ''}`}
                    className={`flex items-center gap-3 px-3 py-2 rounded-md border cursor-pointer transition-colors ${
                      i === picked ? 'border-accent bg-accent-light' : 'border-border hover:bg-surface-hover'
                    }`}
                    data-testid="type-candidate"
                  >
                    <input
                      type="radio"
                      name="type-candidate"
                      checked={i === picked}
                      onChange={() => setPicked(i)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-mono text-sm text-content-primary truncate">{c.messageType}</span>
                      <span className="block text-xs text-content-tertiary truncate">
                        {sourceNames.get(c.sourceId) ?? c.sourceId}
                        {c.framing && ` · framing: ${FRAMING_LABELS[c.framing.kind]}`}
                        {c.unknownBytes > 0 && ` · ${c.unknownBytes} bytes the type does not declare`}
                      </span>
                    </span>
                    <Badge variant={FIT_VARIANT(c)} shape="pill">
                      {c.score}% fit
                    </Badge>
                  </label>
                ))}
              </fieldset>

              {selected && (
                <pre
                  className="max-h-48 overflow-auto rounded-md bg-surface-secondary border border-border p-3 text-xs font-mono text-content-primary"
                  data-testid="detect-preview"
                >
                  {previewOf(selected.decoded)}
                </pre>
              )}

              <div>
                <label htmlFor="detect-pattern" className="block text-sm font-medium text-content-primary mb-1">
                  Subject pattern
                </label>
                <Input
                  id="detect-pattern"
                  size="sm"
                  value={pattern}
                  onChange={(e) => setPattern(e.currentTarget.value)}
                  error={!!patternError}
                  errorMessage={patternError}
                  data-testid="detect-pattern"
                />
                <p className="mt-1 text-xs text-content-tertiary">
                  Saving maps every subject that matches this pattern to the selected type.
                </p>
              </div>
            </>
          )}
        </div>
      </Modal.Body>
    </Modal>
  )
}
