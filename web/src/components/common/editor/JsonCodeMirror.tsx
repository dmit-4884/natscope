import { useEffect, useMemo, useRef, useState } from 'react'
import CodeMirror, { ExternalChange } from '@uiw/react-codemirror'
import { json } from '@codemirror/lang-json'
import { EditorView, keymap, placeholder as cmPlaceholder } from '@codemirror/view'
import { Prec, type Text } from '@codemirror/state'
import { autocompletion } from '@codemirror/autocomplete'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { formatJsonText, samePlace } from '@/utils/jsonText'
import type { SubmitEvent } from '@/hooks/useSubmit'
import type { ProtoSchema } from './protoSchema'
import { protoCompletionSource } from './protoCompletion'

/** Replaces the text of the editor with what `change` makes of it; false when it makes nothing of it. */
export type RewriteText = (change: (text: string) => string | null) => boolean

function rewrite(view: EditorView, change: (text: string) => string | null): boolean {
  const before = view.state.doc.toString()
  const after = change(before)
  if (after === null) return false
  if (after !== before) {
    view.dispatch({
      changes: { from: 0, to: before.length, insert: after },
      selection: { anchor: samePlace(before, view.state.selection.main.head, after) },
      userEvent: 'input.format',
      scrollIntoView: true,
    })
  }
  return true
}

interface Props {
  value: string
  onChange: (value: string) => void
  heightPx: number
  placeholder?: string
  /** Called on Cmd/Ctrl+Enter. */
  onSubmit?: (event: SubmitEvent) => void
  /** Gets a function that formats the text as one edit of the user, which Cmd/Ctrl+S calls too. */
  onReady?: (rewrite: RewriteText) => void
  onFormatted?: (isDone: boolean) => void
  /** When set, completes field names and enum values of this message type. */
  schema?: ProtoSchema
  ariaLabel?: string
}

// Dark theme matching the app's gray-900 editor chrome.
const darkTheme = EditorView.theme(
  {
    '&': { backgroundColor: '#111827', color: '#d1d5db', fontSize: '0.8125rem' },
    '.cm-content': {
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      caretColor: '#e5e7eb',
      padding: '10px 0',
    },
    '.cm-gutters': {
      backgroundColor: '#111827',
      color: '#4b5563',
      border: 'none',
      borderRight: '1px solid #1f2937',
    },
    '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,0.04)' },
    '.cm-activeLineGutter': { backgroundColor: 'rgba(255,255,255,0.06)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
      backgroundColor: 'rgba(59,130,246,0.30) !important',
    },
    '.cm-cursor': { borderLeftColor: '#e5e7eb' },
    '.cm-placeholder': { color: '#9ca3af' },
    '.cm-tooltip': {
      backgroundColor: '#1f2937',
      border: '1px solid #374151',
      color: '#d1d5db',
    },
    '.cm-tooltip-autocomplete ul li[aria-selected]': {
      backgroundColor: '#2563eb',
      color: '#ffffff',
    },
    '.cm-completionDetail': { color: '#9ca3af', fontStyle: 'normal' },
    '.cm-panels': { backgroundColor: '#1f2937', color: '#d1d5db' },
    '.cm-searchMatch': { backgroundColor: 'rgba(251,191,36,0.25)' },
    '.cm-searchMatch-selected': { backgroundColor: 'rgba(251,191,36,0.45)' },
  },
  { dark: true },
)

const jsonHighlight = HighlightStyle.define([
  { tag: tags.propertyName, color: '#67e8f9' },
  { tag: tags.string, color: '#86efac' },
  { tag: tags.number, color: '#fcd34d' },
  { tag: tags.bool, color: '#c4b5fd' },
  { tag: tags.null, color: '#c4b5fd' },
  { tag: tags.punctuation, color: '#9ca3af' },
  { tag: tags.invalid, color: '#fca5a5' },
])

const LONG_WORD_CHARS = 20_000
/** Minified JSON has no spaces either, but its punctuation breaks it. */
const LONG_WORD = new RegExp(`[^\\s",:{}[\\]]{${LONG_WORD_CHARS}}`)

function hasLongWord(doc: Text): boolean {
  for (const line of doc.iterLines()) if (line.length >= LONG_WORD_CHARS && LONG_WORD.test(line)) return true
  return false
}

/** Wraps the lines. Not around a word like a file in base64: Safari would look for its breaks for minutes. */
const wrapping = EditorView.contentAttributes.compute(['doc'], (state) => ({ class: hasLongWord(state.doc) ? '' : 'cm-lineWrapping' }))

export default function JsonCodeMirror({
  value,
  onChange,
  heightPx,
  placeholder,
  onSubmit,
  onReady,
  onFormatted,
  schema,
  ariaLabel,
}: Props) {
  // Keymap handlers go through refs so the extensions array stays stable and
  // CodeMirror isn't reconfigured on every parent render.
  const submitRef = useRef(onSubmit)
  submitRef.current = onSubmit
  const formattedRef = useRef(onFormatted)
  formattedRef.current = onFormatted

  const [view, setView] = useState<EditorView | null>(null)
  // The wrapper holds a new value back while somebody types and then puts it over what was typed meanwhile, so it only gets
  // the first one.
  const [initialValue] = useState(value)
  /** What the editor told and `value` does not show yet. */
  const told = useRef<string[]>([])
  const tell = (text: string) => {
    told.current.push(text)
    onChange(text)
  }
  useEffect(() => {
    if (!view) return
    const echo = told.current.lastIndexOf(value)
    if (echo >= 0) {
      told.current.splice(0, echo + 1)
      return
    }
    told.current = []
    const { doc } = view.state
    if (value !== doc.toString()) {
      view.dispatch({ changes: { from: 0, to: doc.length, insert: value }, annotations: [ExternalChange.of(true)] })
    }
  }, [view, value])

  const extensions = useMemo(() => {
    const ext = [
      json(),
      syntaxHighlighting(jsonHighlight),
      darkTheme,
      wrapping,
      Prec.highest(
        keymap.of([
          {
            // Unlike a `run` command, `any` sees the event and so the repeats of a held key.
            any: (_view, event) => {
              // Return false when unwired so CodeMirror's default behaviour
              // runs instead of silently swallowing the key.
              if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || !submitRef.current) return false
              event.preventDefault()
              submitRef.current(event)
              return true
            },
          },
          {
            key: 'Mod-s',
            run: (target) => {
              formattedRef.current?.(rewrite(target, formatJsonText))
              return true
            },
          },
        ]),
      ),
    ]
    if (placeholder) ext.push(cmPlaceholder(placeholder))
    if (ariaLabel) ext.push(EditorView.contentAttributes.of({ 'aria-label': ariaLabel }))
    if (schema) {
      ext.push(autocompletion({ override: [protoCompletionSource(schema.description, schema.messageType)] }))
    }
    return ext
  }, [schema, placeholder, ariaLabel])

  return (
    <CodeMirror
      value={initialValue}
      onChange={tell}
      onCreateEditor={(created) => {
        setView(created)
        onReady?.((change) => rewrite(created, change))
      }}
      height={`${heightPx}px`}
      theme="none"
      basicSetup={{ autocompletion: false }}
      // Tab leads out of the editor; Cmd/Ctrl+] indents.
      indentWithTab={false}
      extensions={extensions}
    />
  )
}
