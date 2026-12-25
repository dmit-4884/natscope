import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query'
import { settingsClient } from '@/api/grpc/clients'
import { tellTabs } from '@/hooks/sharedData'
import { UserSettings } from '../../domain/entities/UserSettings'
import { toDomainSettings } from '../../adapters/toDomainSettings'
import { settingsKeys } from '../queries/useSettings'

interface UseResetSettingsOptions {
  silent?: boolean
}

/** Resets user settings to server-side defaults. */
export function useResetSettings(options: UseResetSettingsOptions = {}): UseMutationResult<UserSettings, Error, void> {
  const queryClient = useQueryClient()
  return useMutation<UserSettings, Error, void>({
    mutationFn: async (): Promise<UserSettings> => {
      const response = await settingsClient.resetSettings({})
      if (!response.settings) {
        throw new Error('Server returned empty settings after reset')
      }
      return toDomainSettings(response.settings)
    },
    onSuccess: (data) => {
      queryClient.setQueryData(settingsKeys.current, data)
      tellTabs({ changed: ['settings'] })
    },
    meta: { silent: options.silent },
  })
}
