import { z } from 'zod'

export const encodingSchema = z.enum(['auto', 'json', 'proto'])

export type EncodingMode = z.infer<typeof encodingSchema>

export const headersSchema = z.array(z.object({ key: z.string(), value: z.string() }))

export type HeaderDraft = z.infer<typeof headersSchema>[number]
