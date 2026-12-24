import { useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ObjectUploads } from './ObjectUploads'

const uploads = new ObjectUploads()

/** The upload of this tab, which goes on while other pages are open; null for none. */
export function useObjectUpload() {
  const queryClient = useQueryClient()
  const upload = useSyncExternalStore(uploads.subscribe, uploads.getState)
  return {
    upload,
    start: (request: Parameters<ObjectUploads['start']>[1]) => uploads.start(queryClient, request),
    replace: () => uploads.replace(queryClient),
    cancel: uploads.cancel,
  }
}
