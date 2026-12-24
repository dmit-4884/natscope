import { bucketFields, bucketNameError } from '@/components/common/forms/bucketFields'
import type { FormSection } from '@/components/common/forms/ConfigForm'
import { schemaOf, type FieldIssue, type FieldSet } from '@/components/common/forms/fields'
import type { ObjectBucketConfig } from '@/types/management'

export const OBJECT_SECTIONS = {
  basic: { label: 'Basic Configuration', layout: 'column' },
  limits: { label: 'Limits', layout: 'grid' },
  storage: { label: 'Storage Options', layout: 'grid' },
  placement: { label: 'Placement' },
  metadata: { label: 'Metadata' },
} satisfies Record<string, FormSection>

export const OBJECT_FIELDS: FieldSet<ObjectBucketConfig> = bucketFields<ObjectBucketConfig>('my-object-bucket')

export const objectBucketSchema = schemaOf(OBJECT_FIELDS, 'bucket')

export function objectBucketIssues({ bucket }: ObjectBucketConfig): FieldIssue<ObjectBucketConfig>[] {
  const nameError = bucketNameError(bucket.trim())
  if (!bucket.trim()) return [{ field: 'bucket', message: 'Enter a bucket name.', missing: true }]
  return nameError ? [{ field: 'bucket', message: nameError }] : []
}
