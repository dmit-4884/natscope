import { useEffect } from 'react'
import { focusManager, useQueryClient } from '@tanstack/react-query'
import { onTabMessage, rereadSharedData } from '@/hooks/sharedData'
import { forgetConnectionData } from '../connectionData'

/** Keeps the data all tabs share fresh in this one. */
export function useSharedData(): void {
  const queryClient = useQueryClient()

  useEffect(
    () =>
      onTabMessage((message) => {
        if ('moved' in message) forgetConnectionData(queryClient, message.moved)
        else rereadSharedData(queryClient, message.changed)
      }),
    [queryClient],
  )

  useEffect(
    () =>
      focusManager.subscribe((focused) => {
        // The mappings alone: a return to the tab is no reason to decode every message again.
        if (focused) rereadSharedData(queryClient, ['connections', 'settings', 'templates', 'sources'])
        if (focused) void queryClient.invalidateQueries({ queryKey: ['mappings'] })
      }),
    [queryClient],
  )
}
