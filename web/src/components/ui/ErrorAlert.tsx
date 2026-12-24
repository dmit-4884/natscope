import { useState } from 'react'
import { Alert } from './Alert'
import { Button } from './Button'
import { WarningIcon } from './icons'

interface ErrorAlertProps {
  message: string
  className?: string
  compact?: boolean
  /** Loads again what failed; every error of loading has one. */
  onRetry?: () => unknown
}

export default function ErrorAlert({ message, className = '', compact = false, onRetry }: ErrorAlertProps) {
  const [isRetrying, setIsRetrying] = useState(false)
  const retry = async () => {
    setIsRetrying(true)
    await onRetry?.()
    setIsRetrying(false)
  }
  const retryButton = onRetry && (
    <Button variant="secondary" size="sm" loading={isRetrying} onClick={() => void retry()}>
      Retry
    </Button>
  )

  if (compact) {
    return (
      <div role="alert" className={`flex items-center gap-1.5 text-xs text-status-error-text ${className}`}>
        <WarningIcon className="w-3.5 h-3.5 shrink-0" />
        <span>{message}</span>
        {retryButton}
      </div>
    )
  }

  return (
    <Alert variant="error" className={className}>
      <p className="break-words">{message}</p>
      {retryButton && <div className="mt-2">{retryButton}</div>}
    </Alert>
  )
}
