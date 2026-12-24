import type { MessageDraft } from '@/stores/drafts/publishDraft'

type Draft = Pick<MessageDraft, 'messageJson' | 'original'> & Partial<Pick<MessageDraft, 'encoding'>>

/** The payload to send byte for byte, or undefined once the user changed its text or chose how to encode it. */
export function storedPayload({ messageJson, original, encoding = 'auto' }: Draft): string | undefined {
  return original && encoding === 'auto' && messageJson === original.text ? original.dataBase64 : undefined
}

export const base64Size = (base64: string) => Math.floor((base64.length * 3) / 4) - (/=*$/.exec(base64)?.[0].length ?? 0)
