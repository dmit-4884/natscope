import { test, expect, STREAM } from './fixtures'

test.describe('Copy as nats CLI', () => {
  test('stream config copies a valid `nats stream add` command', async ({ page, clipboard, env }) => {
    void env
    await page.goto(env.at(`/streams/${STREAM}/config`))

    await page.getByRole('button', { name: 'Copy as nats CLI' }).click()

    await expect.poll(clipboard.text).toContain(`nats stream add ${STREAM} `)
    const text = await clipboard.text()
    expect(text).toContain("--subjects='e2e.publish.*.*,e2e.plain,e2e.proto.*'")
    expect(text).toContain('--retention=limits')
    expect(text).toContain('--storage=file')
    expect(text).toContain('--max-msgs=10000')
    expect(text).toContain('--max-msg-size=1024')
  })
})
