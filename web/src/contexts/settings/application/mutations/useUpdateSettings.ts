import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query'
import { settingsClient } from '@/api/grpc/clients'
import { tellTabs } from '@/hooks/sharedData'
import { DomainError } from '@/shared'
import type { UserSettings, UserSettingsUpdate } from '../../domain/entities/UserSettings'
import { toDomainSettings } from '../../adapters/toDomainSettings'
import { toUpdateRequest } from '../../adapters/toUpdateRequest'
import { settingsKeys } from '../queries/useSettings'

interface UseUpdateSettingsOptions {
  silent?: boolean
}

/** Saves the given settings; the others stay. */
export function useUpdateSettings(options: UseUpdateSettingsOptions = {}): UseMutationResult<
  UserSettings,
  Error,
  UserSettingsUpdate
> {
  const queryClient = useQueryClient()

  return useMutation<UserSettings, Error, UserSettingsUpdate>({
    mutationFn: async (input): Promise<UserSettings> => {
      const response = await settingsClient.updateSettings(toUpdateRequest(input))
      if (!response.settings) {
        throw DomainError.invariant('Server returned empty settings after update')
      }
      return toDomainSettings(response.settings)
    },
    onSuccess: (data) => {
      queryClient.setQueryData(settingsKeys.detail('current'), data)
      tellTabs({ changed: ['settings'] })
    },
    meta: { silent: options.silent },
  })
}
