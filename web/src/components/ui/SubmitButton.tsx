import { useSubmit } from '@/hooks/useSubmit'
import { Button, type ButtonProps } from './Button'
import { useHoldDialog } from './dialogLock'

export interface SubmitButtonProps extends Omit<ButtonProps, 'onClick'> {
  /** The write to run; return its promise so the button stays locked until it settles. */
  onSubmit: () => unknown
}

/** A button that writes something: a click during the write does not send it twice, and a dialog around it stays open. */
export function SubmitButton({ onSubmit, loading = false, ...props }: SubmitButtonProps) {
  const { submit, isSubmitting } = useSubmit(onSubmit)
  const isRunning = loading || isSubmitting
  useHoldDialog(isRunning)
  return <Button {...props} loading={isRunning} onClick={() => submit()} />
}
