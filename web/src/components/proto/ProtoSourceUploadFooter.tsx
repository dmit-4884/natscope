import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui'
import type { CompileOutcome, SchemaRevision } from '@/api/protoSources'
import { plural } from '@/utils/plural'
import { SchemaUploadPicker } from './SchemaUploadPicker'
import type { PreparedUpload } from './schemaUpload'

interface Props {
  activeSchema?: SchemaRevision
  onUpload: (upload: PreparedUpload) => Promise<CompileOutcome | undefined>
  isUploading: boolean
  /** How the build goes. */
  children: ReactNode
}

export function ProtoSourceUploadFooter({ activeSchema, onUpload, isUploading, children }: Props) {
  const [showPicker, setShowPicker] = useState(!activeSchema)
  const [picked, setPicked] = useState<string | undefined>()

  const handlePick = async (upload: PreparedUpload) => {
    setPicked(upload.summary)
    const result = await onUpload(upload)
    if (result?.valid) setShowPicker(false)
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div className="text-xs text-content-tertiary min-w-0 truncate">
          {activeSchema ? (
            <>
              Uploaded schema <code data-testid="upload-revision">{activeSchema.revision}</code> ·{' '}
              {plural(activeSchema.messageCount, 'message type')}
            </>
          ) : (
            'Nothing uploaded yet'
          )}
        </div>
        {activeSchema && (
          <Button size="sm" variant="secondary" onClick={() => setShowPicker((v) => !v)} data-testid="upload-new-version">
            {showPicker ? 'Cancel' : 'Upload new version'}
          </Button>
        )}
      </div>

      {showPicker && (
        <SchemaUploadPicker onPick={(upload) => void handlePick(upload)} busy={isUploading} selected={picked} />
      )}

      {children}
    </div>
  )
}
