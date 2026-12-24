import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { z } from 'zod'
import { parseIntJson, stringifyJson } from '@/utils/json'
import { configToJson, parseJsonConfig } from '@/utils/jsonConfig'
import { Alert } from './Alert'
import { CopyButton } from './CopyButton'
import { LockClosedIcon } from './icons'

interface JsonEditorProps<T> {
  value: T
  onChange: (value: T) => void
  /** The fields and values the text may hold; anything else is an error that names the field. */
  schema: z.ZodType<T>
  /**
   * Called with what is wrong with the text, or null once it is right. `value` keeps the last correct text, so the
   * parent must not save while there is an error.
   */
  onError: (error: string | null) => void
  /** Text with a mistake that was left unfinished earlier; shown instead of the value. */
  brokenText?: string | null
  /** Called with the text while there is an error, and with null once it is right. */
  onBrokenText?: (text: string | null) => void
  /** Top-level field names that cannot change on update; with `originalValue` they move to a read-only block. */
  immutableFields?: readonly string[]
  /** Marks "edit" mode; null/undefined means create mode, where no field is locked. */
  originalValue?: T | null
  className?: string
}

const NOTHING_LOCKED: Record<string, unknown> = {}

function splitObject(value: unknown, lockedKeys: readonly string[]) {
  const locked: Record<string, unknown> = {}
  const editable: Record<string, unknown> = {}
  for (const [key, field] of Object.entries((value ?? {}) as Record<string, unknown>)) {
    if (lockedKeys.includes(key)) locked[key] = field
    else editable[key] = field
  }
  return { locked, editable }
}

export function JsonEditor<T>({
  value,
  onChange,
  schema,
  onError,
  brokenText = null,
  onBrokenText,
  immutableFields,
  originalValue,
  className = '',
}: JsonEditorProps<T>) {
  const { locked, editable } = useMemo(
    () => (originalValue && immutableFields ? splitObject(value, immutableFields) : { locked: NOTHING_LOCKED, editable: value }),
    [originalValue, immutableFields, value],
  )
  const hasLocked = Object.keys(locked).length > 0

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const lastEmitted = useRef(stringifyJson(value))
  const [error, setError] = useState<string | null>(() =>
    brokenText === null ? null : (parseJsonConfig(brokenText, schema, locked).error ?? null),
  )

  const report = useRef(onError)
  const keepText = useRef(onBrokenText)
  useLayoutEffect(() => {
    report.current = onError
    keepText.current = onBrokenText
  })
  useEffect(() => {
    report.current(error)
  }, [error])
  useEffect(() => () => report.current(null), [])

  // A value set from outside, such as by the form view, replaces the text.
  useEffect(() => {
    const incoming = stringifyJson(value)
    if (incoming === lastEmitted.current || !textareaRef.current) return
    lastEmitted.current = incoming
    textareaRef.current.value = configToJson(editable)
    setError(null)
    keepText.current?.(null)
  }, [value, editable])

  const read = (text: string) => {
    const parsed = parseJsonConfig(text, schema, locked)
    setError(parsed.error ?? null)
    if (parsed.error !== undefined) {
      onBrokenText?.(text)
      return
    }
    if (error !== null) onBrokenText?.(null)
    lastEmitted.current = stringifyJson(parsed.value)
    onChange(parsed.value)
  }

  const format = () => {
    const textarea = textareaRef.current
    if (!textarea) return
    try {
      textarea.value = stringifyJson(parseIntJson(textarea.value), 2)
    } catch {
      /* the text is not JSON; read reports why */
    }
    read(textarea.value)
  }

  return (
    <div className={`flex flex-col h-full gap-3 ${className}`}>
      {hasLocked && (
        <div className="border border-amber-200 rounded-lg overflow-hidden shrink-0">
          <div className="flex items-center justify-between px-3 py-2 bg-status-warning-bg border-b border-amber-200">
            <div className="flex items-center gap-2 text-sm">
              <LockClosedIcon className="w-4 h-4 text-status-warning-text" />
              <span className="font-medium text-amber-800">Read-only fields</span>
              <span className="text-amber-700 hidden sm:inline">
                — locked on update, not sent on save
              </span>
            </div>
            <CopyButton value={configToJson(locked)} variant="inline" size="sm" />
          </div>
          <pre className="p-3 font-mono text-sm bg-status-warning-bg/40 text-gray-700 max-h-48 overflow-auto select-text whitespace-pre m-0">
            {configToJson(locked)}
          </pre>
        </div>
      )}

      <div className="flex flex-col flex-1 min-h-[12rem]">
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm font-medium text-gray-700">{hasLocked ? 'Editable fields' : 'Configuration'}</span>
          <button type="button" onClick={format} className="text-sm text-accent hover:text-blue-800">
            Format JSON
          </button>
        </div>
        <textarea
          ref={textareaRef}
          aria-label="Configuration as JSON"
          aria-invalid={error !== null}
          defaultValue={error !== null && brokenText !== null ? brokenText : configToJson(editable)}
          onInput={(e) => read(e.currentTarget.value)}
          className={`flex-1 w-full p-3 font-mono text-sm border rounded resize-none focus:outline-none min-h-0 focus:ring-2 focus:ring-border-focus ${
            error ? 'border-red-300 bg-status-error-bg' : 'border-border-strong'
          }`}
          spellCheck={false}
        />
        {error && (
          <Alert variant="error" className="mt-2 shrink-0">
            {error}
          </Alert>
        )}
      </div>
    </div>
  )
}
