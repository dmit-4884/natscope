import { getOption, type DescField } from '@bufbuild/protobuf'
import { field as fieldRules } from '@/gen/buf/validate/validate_pb'
import { LiveSettingsSchema, MessageSettingsSchema, PublishSettingsSchema } from '@/gen/types/settings/user_settings_pb'

export interface Bounds {
  min: number
  max: number
}

/** The range the rules of the API give a number, so the page offers what the server takes. */
function boundsOf(field: DescField): Bounds {
  const { type } = getOption(field, fieldRules)
  if (type.case !== 'int32' || type.value.greaterThan.case !== 'gte' || type.value.lessThan.case !== 'lte') {
    throw new Error(`${field.parent.typeName}.${field.name} has no range in its rules`)
  }
  return { min: type.value.greaterThan.value, max: type.value.lessThan.value }
}

export const SETTING_BOUNDS = {
  maxPayloadBytesInList: boundsOf(MessageSettingsSchema.field.maxPayloadBytesInList),
  maxDisplayRate: boundsOf(LiveSettingsSchema.field.maxDisplayRate),
  publishTimeoutSec: boundsOf(PublishSettingsSchema.field.publishTimeoutSec),
}
