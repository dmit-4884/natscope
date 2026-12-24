import type { ProtoSource, ProtoSourceType } from '@/api/protoSources'
import { Button, Input } from '@/components/ui'
import { repositoryHost, repositoryServer } from './repositoryServer'

interface Props {
  sourceType: ProtoSourceType
  /** The source as it is stored; undefined before it is created. */
  saved?: ProtoSource
  /** The repository in the form. */
  repository: string
  token: string
  onTokenChange: (token: string) => void
  /** The user wants the stored token gone. */
  isRemoved: boolean
  onRemovedChange: (isRemoved: boolean) => void
  disabled?: boolean
}

/** The access token of a source. The stored one is never shown; the field says what becomes of it. */
export function SourceTokenField({ sourceType, saved, repository, token, onTokenChange, isRemoved, onRemovedChange, disabled }: Props) {
  const hasToken = !!saved?.hasToken
  const isMoved =
    hasToken &&
    repository.trim() !== saved.repository &&
    repositoryServer(sourceType, repository) !== repositoryServer(sourceType, saved.repository)
  const isKept = hasToken && !isMoved && !isRemoved
  const isLost = !!saved?.secretsMissing && !token && !isRemoved

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <label htmlFor="token" className="block text-sm font-medium text-gray-700">
          Access Token {isKept && <span className="text-content-muted font-normal">(a token is saved, leave empty to keep it)</span>}
        </label>
        {(hasToken || saved?.secretsMissing) && !isMoved && !token && (
          <Button type="button" size="sm" variant="ghost" onClick={() => onRemovedChange(!isRemoved)} disabled={disabled}>
            {isRemoved ? 'Keep token' : 'Remove token'}
          </Button>
        )}
      </div>
      <Input
        id="token"
        type="password"
        value={token}
        onChange={(e) => onTokenChange(e.target.value)}
        placeholder={isKept ? '********' : sourceType === 'bsr' ? 'BSR token, for private modules' : 'Personal access token'}
        disabled={disabled}
      />
      {isMoved && !token && repository.trim() !== '' && (
        <p className="mt-2 text-xs text-status-warning-text" data-testid="token-moved">
          The saved token belongs to {repositoryHost(sourceType, saved.repository)}. Natscope does not send it to another
          server and removes it when you save. Enter a token if {repositoryHost(sourceType, repository)} needs one.
        </p>
      )}
      {isLost && (
        <p className="mt-2 text-xs text-status-error-text" data-testid="token-lost">
          The saved token is not in the secret vault any more. Enter it again, or remove it if the repository needs none.
        </p>
      )}
      {isRemoved && !isMoved && !token && (
        <p className="mt-2 text-xs text-content-tertiary">The saved token is removed when you save.</p>
      )}
    </div>
  )
}
