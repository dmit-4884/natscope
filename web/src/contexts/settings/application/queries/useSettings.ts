import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { settingsClient } from '@/api/grpc/clients'
import { UserSettings } from '../../domain/entities/UserSettings'
import { toDomainSettings } from '../../adapters/toDomainSettings'

export const settingsKeys = {
  current: ['settings', 'current'] as const,
}

/** Loads user settings ; the defaults when the server has none. */
export function useSettings(): UseQueryResult<UserSettings, Error> {
  return useQuery({
    queryKey: settingsKeys.current,
    queryFn: async (): Promise<UserSettings> => {
      const response = await settingsClient.getSettings({})
      if (!response.settings) {
        return UserSettings.default()
      }
      return toDomainSettings(response.settings)
    },
    staleTime: 30_000,
  })
}
