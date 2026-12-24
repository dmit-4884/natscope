/** What the clients of NATS accept as the name of a key; the server itself stores any. */
const CLIENT_KEY = /^[-/_=a-zA-Z0-9]+(?:\.[-/_=a-zA-Z0-9]+)*$/

/** Why natscope does not write a key of this name, or null. */
export function keyNameError(name: string): string | null {
  if (name === '' || CLIENT_KEY.test(name)) return null
  return 'Use letters without accents, digits and - / _ = with single dots between them: NATS clients refuse any other key name'
}
