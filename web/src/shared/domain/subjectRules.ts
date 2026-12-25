/** What no subject may have; undefined for nothing wrong. */
function commonError(subject: string): string | undefined {
  if (/\s/.test(subject)) return 'A subject cannot contain spaces.'
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(subject)) return 'A subject cannot contain control characters.'
  if (subject.split('.').includes('')) return 'A subject cannot have empty parts (leading, trailing or doubled dots).'
  return undefined
}

/** What is wrong with a subject that may have wildcards; undefined for nothing, and while there is none. */
export function validateSubject(text: string): string | undefined {
  const subject = text.trim()
  if (subject === '') return undefined
  const common = commonError(subject)
  if (common) return common
  const tokens = subject.split('.')
  for (const [index, token] of tokens.entries()) {
    if (token.includes('>') && token !== '>') return "'>' must be a whole part of the subject."
    if (token.includes('*') && token !== '*') return "'*' must be a whole part of the subject."
    if (token === '>' && index !== tokens.length - 1) return "'>' must be the last part of the subject."
  }
  return undefined
}

/** What is wrong with the subject of one message; undefined for nothing, and while there is none. */
export function validateLiteralSubject(text: string): string | undefined {
  const subject = text.trim()
  if (subject === '') return undefined
  const hasWildcard = subject.split('.').some((token) => token === '*' || token === '>')
  return commonError(subject) ?? (hasWildcard ? 'Enter a literal subject, without * or > wildcards.' : undefined)
}
