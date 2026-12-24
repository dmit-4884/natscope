import { useState } from 'react'
import { DontAskAgainCheckbox } from '@/components/common/DontAskAgainCheckbox'
import { DestructiveConfirm, type DestructiveConfirmProps } from '@/components/ui'
import { ConnectionTarget } from './ConnectionTarget'

interface Props extends DestructiveConfirmProps {
  /** Offers to skip the question from now on; called on confirm when the user takes it. */
  onDontAskAgain?: () => void
}

/** `DestructiveConfirm` for what lives on a NATS server: it names the connection too. */
export function ConnectionConfirm({ extra, onDontAskAgain, onConfirm, ...props }: Props) {
  const [dontAskAgain, setDontAskAgain] = useState(false)
  return (
    <DestructiveConfirm
      {...props}
      extra={
        <>
          <ConnectionTarget />
          {extra}
          {onDontAskAgain && <DontAskAgainCheckbox checked={dontAskAgain} onChange={setDontAskAgain} />}
        </>
      }
      onConfirm={() => {
        if (dontAskAgain) onDontAskAgain?.()
        return onConfirm()
      }}
    />
  )
}
