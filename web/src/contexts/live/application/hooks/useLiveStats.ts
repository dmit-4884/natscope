import { create } from 'zustand'

/** Totals and rate of the open live stream. */
interface LiveStats {
  messagesReceived: number
  messagesDropped: number
  msgPerSecond: number
  isConnected: boolean
}

interface LiveStatsStore {
  stats: LiveStats | null
  setStats: (stats: LiveStats | null) => void
}

export const useLiveStatsStore = create<LiveStatsStore>((set) => ({
  stats: null,

  setStats: (stats) => set({ stats }),
}))
