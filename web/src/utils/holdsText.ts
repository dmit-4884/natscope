/** Whether any of the texts holds what the user looks for, in any case and without the spaces around it; an empty search fits all. */
export function holdsText(search: string, ...texts: (string | undefined)[]): boolean {
  const needle = search.trim().toLowerCase()
  return !needle || texts.some((text) => text?.toLowerCase().includes(needle))
}
