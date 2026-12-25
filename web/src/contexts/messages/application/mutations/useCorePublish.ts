import { useMutation } from '@tanstack/react-query'
import { publishCoreMessage } from '@/api/publish'

export function useCorePublish() {
  return useMutation({
    mutationFn: publishCoreMessage,
    meta: { silent: true },
  })
}
