interface Props {
  /** What the secret is called, such as "password". */
  secret: string
  servers: string[]
}

/** Says under the field of a stored secret why it does not go to the servers in the form. */
export function SecretMovedNote({ secret, servers }: Props) {
  return (
    <p data-testid="secret-moved" className="mt-2 text-xs text-status-warning-text break-words">
      Natscope sends the saved {secret} to the saved servers only. Enter it again to use{' '}
      <span className="font-mono">{servers.join(', ')}</span>.
    </p>
  )
}
