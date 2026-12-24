import { useState } from 'react'
import { getErrorMessage } from '@/api/errors'
import { ConnectionConfirm } from '@/components/connections/ConnectionConfirm'
import type { DestructiveConfirmProps } from '@/components/ui'
import { isKeyChanged, useDeleteKVKey, usePurgeKVKey, useReadKVKey } from '@/contexts/kv'
import { useConfirmation } from '@/contexts/settings'
import type { KVEntry } from '@/types/management'
import { toast } from '@/utils/toast'
import { LostValue } from './LostValue'

export type Removal = 'delete' | 'purge'

interface Question {
  removal: Removal
  name: string
  /** The value the user agrees to lose. The server refuses once the key has another one. */
  entry: KVEntry
  /** Somebody changed the key after the user asked for the removal. */
  changed?: boolean
}

/** `history` is how many revisions the bucket keeps per key; undefined while nobody knows. */
function wording({ removal, name }: Question, history: number | undefined): Pick<DestructiveConfirmProps, 'title' | 'description' | 'confirmLabel'> {
  const key = <strong className="break-all">{name}</strong>
  if (removal === 'purge') {
    return {
      title: 'Purge Key',
      description: (
        <span>
          This removes the key {key} for good: its current value and every older revision. Nothing can be restored. To keep the
          history, use Delete.
        </span>
      ),
      confirmLabel: 'Purge Key',
    }
  }
  return {
    title: 'Delete Key',
    description: (
      <span>
        This removes the key {key}.{' '}
        {history === 1
          ? 'The bucket keeps one revision per key, so its value cannot be restored.'
          : 'Its history stays in the bucket, and you can restore the value from there.'}
      </span>
    ),
    confirmLabel: 'Delete Key',
  }
}

interface Options {
  connectionId: string
  bucket: string
  history: number | undefined
  onRemoved: (name: string, removal: Removal) => void
}

/** Deletes and purges keys. The user sees the value that goes, and no other one goes. */
export function useKeyRemoval({ connectionId, bucket, history, onRemoved }: Options) {
  const [question, setQuestion] = useState<Question | null>(null)
  const readKey = useReadKVKey(connectionId, bucket)
  const removers = { delete: useDeleteKVKey(connectionId, bucket), purge: usePurgeKVKey(connectionId, bucket) }
  const confirmations = { delete: useConfirmation('deleteKvKey'), purge: useConfirmation('purgeKvHistory') }

  const read = (name: string) =>
    readKey(name).catch((error: unknown) => {
      toast.error(`Nothing was removed: cannot read ${name}. ${getErrorMessage(error)}`)
      return null
    })

  const remove = async (asked: Question) => {
    const { removal, name, entry } = asked
    try {
      await removers[removal].mutateAsync({ key: name, revision: entry.revision })
      onRemoved(name, removal)
      setQuestion(null)
    } catch (error) {
      const current = isKeyChanged(error) ? await read(name) : null // any other error is toasted by the hook
      setQuestion(current && { ...asked, entry: current, changed: true })
    }
  }

  /** `shown` is the value on the screen, which the user decides on; without it the key is read first. */
  const request = async (removal: Removal, name: string, shown?: KVEntry) => {
    const entry = shown ?? (await read(name))
    if (!entry) return
    if (confirmations[removal].enabled) setQuestion({ removal, name, entry })
    else await remove({ removal, name, entry })
  }

  const dialog = question && (
    <ConnectionConfirm
      isOpen
      {...wording(question, history)}
      extra={<LostValue {...question} />}
      onDontAskAgain={confirmations[question.removal].disable}
      onCancel={() => setQuestion(null)}
      onConfirm={() => remove(question)}
    />
  )
  return { request, dialog }
}
