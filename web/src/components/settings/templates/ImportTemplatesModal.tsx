import { useRef, useState } from 'react'
import { describeFailure } from '@/api/errors'
import { Modal, Button, SubmitButton } from '@/components/ui'
import { useSubmit } from '@/hooks/useSubmit'
import type { TemplateValues } from './TemplateEditModal'
import { parseImport, parseImportFile, type ParsedImport } from './templateImportExport'

interface Props {
  isOpen: boolean
  onClose: () => void
  /** Rejects when nothing was imported; the dialog then stays with what was pasted. */
  onImport: (templates: TemplateValues[]) => Promise<void>
}

export function ImportTemplatesModal({ isOpen, onClose, onImport }: Props) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)

  const reset = () => {
    setText('')
    setError('')
  }

  const close = () => {
    reset()
    onClose()
  }

  const importParsed = async (result: ParsedImport) => {
    setError('')
    if (!result.ok) {
      setError(result.error)
      return
    }
    try {
      await onImport(result.templates)
      close()
    } catch (error) {
      setError(describeFailure('import the templates', error))
    }
  }
  const { submit, isSubmitting } = useSubmit(() => importParsed(parseImport(text)))

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      title="Import templates"
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={close}>Cancel</Button>
          <SubmitButton disabled={!text.trim()} loading={isSubmitting} onSubmit={submit}>Import</SubmitButton>
        </>
      }
    >
      <div className="px-6 py-4 space-y-4">
        <p className="text-sm text-content-secondary">
          Paste JSON exported from Natscope, or pick a file. Existing templates are kept — imported ones are appended with new IDs.
        </p>
        <div>
          <Button variant="secondary" size="sm" onClick={() => fileInputRef.current?.click()}>
            Choose file…
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) await importParsed(await parseImportFile(file))
            }}
          />
        </div>
        <div>
          <label htmlFor="import-templates-json" className="block text-sm font-medium text-gray-700 mb-1">Or paste JSON</label>
          <textarea
            id="import-templates-json"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder='{"version": 1, "templates": [...]}'
            spellCheck={false}
            className="w-full h-40 rounded-md border border-border-field px-3 py-2 text-xs font-mono focus:border-border-focus focus:ring-1 focus:ring-border-focus focus:outline-none"
          />
        </div>
        {error && (
          <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 break-words">
            {error}
          </div>
        )}
      </div>
    </Modal>
  )
}
