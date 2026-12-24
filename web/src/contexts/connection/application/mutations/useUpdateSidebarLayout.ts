import { useMutation, useQueryClient } from '@tanstack/react-query'
import { getErrorMessage } from '@/api/errors'
import { updateSidebarLayout, type SidebarChange, type SidebarLayout, type SidebarSection } from '@/api/connections'
import { tellTabs } from '@/hooks/sharedData'
import { toast } from '@/utils/toast'
import { applySidebarChange } from '../../domain/sidebarLayout'
import { connectionKeys } from '../queries/connectionKeys'
import { EMPTY_SIDEBAR_LAYOUT } from '../queries/useSidebarLayout'

export function useUpdateSidebarLayout(connectionId: string, section: SidebarSection) {
  const queryClient = useQueryClient()
  const queryKey = connectionKeys.sidebarLayout(connectionId)

  return useMutation({
    mutationKey: queryKey,
    // One after another, as each change builds on the layout the previous one left.
    scope: { id: queryKey.join('/') },
    mutationFn: (change: SidebarChange) => updateSidebarLayout(connectionId, section, change),
    onMutate: async (change) => {
      await queryClient.cancelQueries({ queryKey })
      queryClient.setQueryData<SidebarLayout>(queryKey, (layout = EMPTY_SIDEBAR_LAYOUT) => ({
        ...layout,
        [section]: applySidebarChange(layout[section], change),
      }))
    },
    onSuccess: (layout) => {
      // An answer to an earlier change would undo the later ones on screen.
      if (queryClient.isMutating({ mutationKey: queryKey }) === 1) queryClient.setQueryData(queryKey, layout)
      tellTabs({ changed: ['connections'] })
    },
    onError: (error) => {
      void queryClient.invalidateQueries({ queryKey })
      toast.error(`Failed to save the sidebar order: ${getErrorMessage(error)}`)
    },
  })
}
