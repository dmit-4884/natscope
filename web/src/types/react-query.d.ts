import '@tanstack/react-query'

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      silent?: boolean
      /** What the mutation does; completes "failed to", such as `delete the mapping`. */
      action?: string
    }
  }
}
