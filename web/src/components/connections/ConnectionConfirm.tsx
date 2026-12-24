import { DestructiveConfirm, type DestructiveConfirmProps } from '@/components/ui'
import { ConnectionTarget } from './ConnectionTarget'

/** `DestructiveConfirm` for what lives on a NATS server: it names the connection too. */
export function ConnectionConfirm({ extra, ...props }: DestructiveConfirmProps) {
  return (
    <DestructiveConfirm
      {...props}
      extra={
        <>
          <ConnectionTarget />
          {extra}
        </>
      }
    />
  )
}
