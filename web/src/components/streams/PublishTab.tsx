import { useOutletContext } from 'react-router-dom'
import { useServerCapabilities } from '@/contexts/connection'
import { usePublishDraft } from '@/stores/drafts/publishDraft'
import PublishContent from './PublishContent'
import { optionAvailability } from './publish/publishOptions'
import type { StreamViewOutletContext } from './StreamView'

export default function PublishTab() {
  const {
    scope,
    connectionId,
    connectionName,
    streamName,
    streamGone,
    subjects,
    streamMaxMsgSize,
    streamWithoutAck,
    streamPublishFeatures,
    handleOpenMappings,
  } = useOutletContext<StreamViewOutletContext>()
  const { unsupportedReason } = useServerCapabilities(connectionId)
  const { pattern, message, savedIn, setPattern, setMessage } = usePublishDraft(scope)

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex-1 overflow-auto">
        <PublishContent
          subjects={subjects}
          connectionId={connectionId}
          connectionName={connectionName}
          streamName={streamName}
          streamGone={streamGone}
          subjectPattern={pattern}
          onSubjectPatternChange={setPattern}
          draft={message}
          onDraftChange={setMessage}
          savedIn={savedIn}
          maxMsgSize={streamMaxMsgSize}
          withoutAck={streamWithoutAck}
          onOpenMappings={handleOpenMappings}
          jetStreamOptions={optionAvailability(unsupportedReason, streamPublishFeatures)}
        />
      </div>
    </div>
  )
}
