import { Alert, Button } from '@/components/ui'
import type { MessageDraft } from '@/stores/drafts/publishDraft'
import { formatBytes } from '@/utils/formatters'
import { base64Size, storedPayload } from './originalPayload'

interface Props {
  draft: Pick<MessageDraft, 'messageJson' | 'original' | 'literal' | 'leftOut' | 'headers'> & Partial<Pick<MessageDraft, 'encoding'>>
  onChange: (change: Partial<MessageDraft>) => void
}

function payloadText({ messageJson, original }: Pick<MessageDraft, 'messageJson' | 'original'>, unchanged: boolean): { text: string; warning: boolean } {
  const { dataBase64, text, loss } = original!
  const size = formatBytes(base64Size(dataBase64))
  const binary = text === '' && dataBase64 !== ''
  if (unchanged && binary) return { text: `The payload is ${size} of binary data without a text form. It goes out byte for byte; a text typed here replaces it.`, warning: false }
  if (unchanged) {
    return { text: `The payload goes out byte for byte as it was stored (${size}), as long as you do not change it.${loss ? ` An edited one lacks a part: ${loss}.` : ''}`, warning: false }
  }
  if (binary) return { text: messageJson === '' ? 'The stored binary payload is replaced by an empty one.' : 'Your text replaces the stored binary payload.', warning: true }
  if (loss) return { text: `You changed the payload, so it is built anew and lacks a part of the stored one: ${loss}.`, warning: true }
  return { text: 'You changed the payload, so your text goes out in place of the stored one.', warning: false }
}

/** Says what a message sent again keeps of the stored one, before it is sent. */
export function OriginalNotice({ draft, onChange }: Props) {
  const { original, literal = [], leftOut = [], messageJson, headers } = draft
  const kept = literal.filter((placeholder) => messageJson.includes(placeholder) || headers.some(({ value }) => value.includes(placeholder)))
  if (!original && kept.length === 0 && leftOut.length === 0) return null
  const unchanged = storedPayload(draft) !== undefined
  const payload = original && payloadText(draft, unchanged)

  return (
    <Alert variant={payload?.warning ? 'warning' : 'info'} title="Sending a stored message again" data-testid="original-notice">
      <ul className="space-y-1">
        {payload && (
          <li data-testid="original-payload" data-unchanged={unchanged}>
            {payload.text}{' '}
            {!unchanged && (
              <Button size="sm" variant="ghost" onClick={() => onChange({ messageJson: original.text, encoding: 'auto' })}>
                Restore the stored payload
              </Button>
            )}
          </li>
        )}
        {kept.length > 0 && (
          <li data-testid="original-literal">
            {kept.join(', ')} came with the message, so nothing is filled in there.{' '}
            <Button size="sm" variant="ghost" onClick={() => onChange({ literal: undefined, original: undefined })}>
              Fill in the placeholders
            </Button>
          </li>
        )}
        {leftOut.length > 0 && (
          <li data-testid="original-left-out">
            Not taken over: {leftOut.join(', ')}. NATS acts on such headers, so add one yourself if you want it again.
          </li>
        )}
      </ul>
    </Alert>
  )
}
