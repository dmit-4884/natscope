/**
 * UI Component Library
 *
 * This module exports all reusable UI components for the Natscope application.
 * Components are designed to be consistent with the existing visual style while providing
 * a unified API for common UI patterns.
 *
 * @example
 * import { Button, Input, Card, Modal, Badge } from '@/components/ui'
 */

// Core components
export { Button } from './Button'
export { SubmitButton } from './SubmitButton'
export { buttonClassName } from './buttonStyles'
export { Input } from './Input'
export { ParsedInput } from './ParsedInput'
export { NumberField, Int64Field } from './NumberField'
export { DurationField } from './DurationField'
export { DateTimeField } from './DateTimeField'
export { FieldErrors } from './FieldErrors'
export { fixFieldsFirst } from './reportFieldError'
export { Modal } from './Modal'
export { DestructiveConfirm, type DestructiveConfirmProps } from './DestructiveConfirm'

// Feedback components
export { Alert } from './Alert'
export { Badge, type BadgeProps } from './Badge'
export { Spinner } from './Spinner'
export { SkeletonRows } from './Skeleton'
export { EmptyState } from './EmptyState'
export { StaleNotice } from './StaleNotice'
export { QueryErrorState } from './QueryErrorState'

// Form components
export { Select } from './Select'
export { Dropdown } from './Dropdown'
export { OverflowMenu } from './OverflowMenu'
export { SearchableSelect, type SearchableSelectOption } from './SearchableSelect'
export { SearchInput } from './SearchInput'
export { Toggle } from './Toggle'
export { JsonEditor } from './JsonEditor'

// Navigation components
export { Tabs } from './Tabs'
export { tabPanelProps } from './tabPanel'
export { scrollWithin, usePopupPlacement } from './popupPlacement'
export { useListKeys } from './useListKeys'

// Action components
export { CopyButton } from './CopyButton'
export { RowActionButton } from './RowActionButton'

// Data display components
export { DataTable, type DataTableColumn } from './DataTable'

// Status components
export { FilterChip, FilterChipsGroup } from './FilterChip'

export {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronUpIcon,
  CloseIcon,
  PlusIcon,
  TrashIcon,
  EraserIcon,
  PencilIcon,
  RefreshIcon,
  CheckIcon,
  WarningIcon,
  PauseIcon,
  CopyIcon,
  ClipboardIcon,
  DocumentIcon,
  SearchIcon,
  DownloadIcon,
  UploadIcon,
  InfoIcon,
  BoltIcon,
  LogoIcon,
  LockClosedIcon,
  UsersIcon,
  EyeIcon,
  EyeOffIcon,
  SwitchHorizontalIcon,
  StarIcon,
  StarSolidIcon,
  DragHandleIcon,
  MinusIcon,
  FitViewIcon,
  RelationsIcon,
  GlobeIcon,
  SignalIcon,
  ServicesIcon,
  ReplyIcon,
  PlayIcon,
  StopIcon,
  StreamsIcon,
  KVStoreIcon,
  ObjectStoreIcon,
} from './icons'
