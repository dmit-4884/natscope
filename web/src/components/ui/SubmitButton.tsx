import { useSubmit } from '@/hooks/useSubmit'
import { Button, type ButtonProps } from './Button'

export interface SubmitButtonProps extends Omit<ButtonProps, 'onClick'> {
  /** The write to run; return its promise so the button stays locked until it settles. */
  onSubmit: () => unknown
}

/** A button that writes something: a double click or a click during the write does not send it twice. */
export function SubmitButton({ onSubmit, loading = false, ...props }: SubmitButtonProps) {
  const { submit, isSubmitting } = useSubmit(onSubmit)
  return <Button {...props} loading={loading || isSubmitting} onClick={(event) => submit(event)} />
}
