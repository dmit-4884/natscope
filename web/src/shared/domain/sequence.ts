interface Sequenced {
  sequence?: number
  /** The digits of a sequence the number cannot hold exactly. */
  exact_sequence?: string
}

/** Whether the number stands for this sequence only. JavaScript rounds larger ones, so neighbours share a number. */
export function isAddressable(sequence: number): boolean {
  return Number.isSafeInteger(sequence)
}

/** Reads a sequence off the wire. */
export function fromWireSequence(sequence: bigint): { sequence: number; exact_sequence?: string } {
  const rounded = Number(sequence)
  return isAddressable(rounded) ? { sequence: rounded } : { sequence: rounded, exact_sequence: sequence.toString() }
}

export function inexactSequenceText(label: string): string {
  return `Sequence ${label} is above ${Number.MAX_SAFE_INTEGER}. A browser cannot tell such a sequence from the ones next to it, so Natscope does not delete, load, bookmark or page from it.`
}

/** The sequence to send to the server; throws when the number may stand for a neighbour. */
export function toWireSequence(sequence: number): bigint {
  if (!isAddressable(sequence)) throw new Error(inexactSequenceText(String(sequence)))
  return BigInt(sequence)
}

/** The sequence as the stream has it, for display and to tell messages apart. */
export function sequenceLabel({ sequence, exact_sequence }: Sequenced): string {
  return exact_sequence ?? String(sequence ?? '')
}

/** The id of a stored message in the lists and in links. */
export function historyId(message: Sequenced): string {
  return `history-${sequenceLabel(message)}`
}
