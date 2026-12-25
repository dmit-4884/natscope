import { test, expect, PROTO_MESSAGE_TYPE } from './fixtures'
import {
  createKVBucket,
  createMapping,
  deleteKVBucket,
  deleteMappingsByPrefix,
  getKVBytes,
  putKVBytes,
  putKVProto,
  resetSettings,
  restoreSettings,
  getSettings,
} from './api'

const RUN = Date.now()
const MAPPED = `e2e_kvp_mapped_${RUN}`
const DETECTED = `e2e_kvp_auto_${RUN}`

let snapshot: Awaited<ReturnType<typeof getSettings>>
test.beforeAll(async () => {
  snapshot = await getSettings()
  await resetSettings()
})
test.afterAll(async () => {
  await deleteMappingsByPrefix('$KV.e2e_kvp_')
  await restoreSettings(snapshot)
})

test.describe('KV Protobuf values', () => {
  test('a mapped bucket stores and edits JSON as Protobuf', async ({ page, env }) => {
    await createKVBucket(env.connectionId, MAPPED)
    await createMapping({ pattern: `$KV.${MAPPED}.>`, messageType: PROTO_MESSAGE_TYPE, sourceId: env.protoSourceId })
    try {
      await page.goto(env.at(`/kv/${MAPPED}`))
      await page.getByRole('button', { name: 'Create New Key' }).click()
      await page.getByPlaceholder('my.key.name').fill('limits')
      await expect(page.getByTestId('kv-new-proto')).toContainText(PROTO_MESSAGE_TYPE)
      await page.getByPlaceholder(`JSON for ${PROTO_MESSAGE_TYPE}`).fill('{"name":"cfg","count":4}')
      await page.getByRole('button', { name: 'Create Key' }).click()

      await page.getByText('limits', { exact: true }).click()
      const bar = page.getByTestId('kv-proto')
      await expect(bar).toContainText(PROTO_MESSAGE_TYPE)
      await expect(bar).toContainText(`via $KV.${MAPPED}.>`)
      const value = page.getByLabel('Key value')
      await expect(value).toHaveValue(/"name": "cfg"/)

      await value.fill('{"name":"cfg","count":5}')
      await page.getByRole('button', { name: 'Save Value' }).click()
      await expect(page.getByText('Rev 2')).toBeVisible()
      await expect(value).toHaveValue(/"count": 5/)

      await page.getByTestId('kv-raw-toggle').click()
      await expect(page.getByTestId('wire-view')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Save Value' })).toBeDisabled()
      await page.getByTestId('kv-raw-toggle').click()

      await page.getByRole('button', { name: 'History' }).click()
      const history = page.getByRole('dialog', { name: 'History: limits' })
      await expect(history).toContainText('"count": 4')
      await expect(history).toContainText('"count": 5')
    } finally {
      await deleteKVBucket(env.connectionId, MAPPED)
    }
  })

  test('an unmapped bucket shows the detected type and saves it as a mapping', async ({ page, env }) => {
    await createKVBucket(env.connectionId, DETECTED)
    await putKVProto(env.connectionId, DETECTED, 'profile', {
      messageType: PROTO_MESSAGE_TYPE,
      sourceId: env.protoSourceId,
      json: '{"name":"guess","count":2,"tags":["a"]}',
    })
    try {
      await page.goto(env.at(`/kv/${DETECTED}`))
      await page.getByText('profile', { exact: true }).click()
      await expect(page.getByTestId('kv-decoded-auto')).toBeVisible()
      await expect(page.getByLabel('Key value')).toHaveValue(/"name": "guess"/)

      await page.getByTestId('kv-save-mapping').click()
      await expect(
        page.locator('[data-sonner-toast]').getByText(`Mapped $KV.${DETECTED}.> to ${PROTO_MESSAGE_TYPE}`),
      ).toBeVisible()
      await expect(page.getByTestId('kv-proto')).toContainText(`via $KV.${DETECTED}.>`)
      await expect(page.getByTestId('kv-decoded-auto')).toBeHidden()
    } finally {
      await deleteKVBucket(env.connectionId, DETECTED)
    }
  })

  test('a value the schema cannot hold whole is read-only', async ({ page, env }) => {
    const bucket = `e2e_kvp_lossy_${RUN}`
    const known = [0x0a, 0x03, 0x63, 0x66, 0x67, 0x10, 0x04]
    const unknownField = [...known, 0x48, 0x07]
    await createKVBucket(env.connectionId, bucket)
    await createMapping({ pattern: `$KV.${bucket}.>`, messageType: PROTO_MESSAGE_TYPE, sourceId: env.protoSourceId })
    try {
      await putKVBytes(env.connectionId, bucket, 'newer', unknownField)
      await putKVBytes(env.connectionId, bucket, 'cut', [...known, 0x1a, 0x05, 0x61])
      await putKVBytes(env.connectionId, bucket, 'whole', known)
      await page.goto(env.at(`/kv/${bucket}`))
      const value = page.getByLabel('Key value')
      const save = page.getByRole('button', { name: 'Save Value' })

      await page.getByRole('button', { name: 'newer', exact: true }).click()
      await expect(page.getByTestId('kv-read-only')).toContainText('1 field the schema does not know')
      await expect(value).not.toBeEditable()
      await expect(save).toBeDisabled()

      await page.getByRole('button', { name: 'cut', exact: true }).click()
      await expect(page.getByTestId('kv-read-only')).toContainText('only its first 7 B decoded')
      await expect(value).not.toBeEditable()

      await page.getByRole('button', { name: 'whole', exact: true }).click()
      await expect(page.getByTestId('kv-read-only')).toHaveCount(0)
      await expect(value).toBeEditable()
      expect(await getKVBytes(env.connectionId, bucket, 'newer')).toEqual(unknownField)
    } finally {
      await deleteKVBucket(env.connectionId, bucket)
    }
  })
})
