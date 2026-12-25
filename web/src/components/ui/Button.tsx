import { forwardRef, type ReactNode, type ButtonHTMLAttributes } from 'react'
import { cn } from '@/utils/cn'
import { Spinner } from './Spinner'
import { buttonClassName, type ButtonSize, type ButtonVariant } from './buttonStyles'
import { useIsDialogLocked } from './dialogLock'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Button style variant */
  variant?: ButtonVariant
  /** Button size */
  size?: ButtonSize
  /** Show loading spinner and ignore clicks; the button keeps the focus, so the keyboard stays where it was */
  loading?: boolean
  /** Icon to show on the left side */
  icon?: ReactNode
  /** Icon to show on the right side */
  iconRight?: ReactNode
  /** Make button full width */
  fullWidth?: boolean
  /** Button content */
  children?: ReactNode
}

const iconSizeStyles = {
  sm: 'w-3.5 h-3.5',
  md: 'w-4 h-4',
  lg: 'w-5 h-5',
}

/**
 * Primary UI button component
 *
 * @example
 * // Primary button
 * <Button variant="primary">Save</Button>
 *
 * @example
 * // With icon and loading
 * <Button icon={<SaveIcon />} loading={isSaving}>
 *   Save Changes
 * </Button>
 *
 * @example
 * // Danger button
 * <Button variant="danger" size="sm">Delete</Button>
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      loading = false,
      disabled = false,
      icon,
      iconRight,
      fullWidth = false,
      className,
      children,
      type = 'button',
      onClick,
      ...props
    },
    ref
  ) => {
    const isInert = useIsDialogLocked() || loading
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled}
        aria-disabled={isInert || undefined}
        onClick={isInert ? (event) => event.preventDefault() : onClick}
        className={cn(
          buttonClassName(variant, size),
          // Full width
          fullWidth && 'w-full',
          // Loading state
          loading && 'relative text-transparent cursor-not-allowed',
          isInert && !loading && 'opacity-50 cursor-not-allowed',
          className
        )}
        {...props}
      >
        {/* Loading spinner overlay */}
        {loading && (
          <span className="absolute inset-0 flex items-center justify-center">
            <Spinner isDecorative color={variant === 'primary' || variant === 'danger' ? 'white' : 'currentColor'} className={iconSizeStyles[size]} />
          </span>
        )}

        {/* Left icon */}
        {icon && <span className={cn(iconSizeStyles[size], 'flex-shrink-0')}>{icon}</span>}

        {/* Children */}
        {children}

        {/* Right icon */}
        {iconRight && <span className={cn(iconSizeStyles[size], 'flex-shrink-0')}>{iconRight}</span>}
      </button>
    )
  }
)

Button.displayName = 'Button'
