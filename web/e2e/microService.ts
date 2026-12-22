import { randomUUID } from 'node:crypto'
import { connect, type Socket } from 'node:net'

/** What an endpoint answers: a payload, a service error, or null to stay silent. */
type Answer = { data: string; error?: { code: string; message: string } } | null

export interface MicroEndpointSpec {
  name: string
  subject: string
  answer: (data: string, subject: string) => Answer
}

export interface MicroServiceSpec {
  name: string
  version?: string
  description?: string
  endpoints: MicroEndpointSpec[]
}

/** Serves one NATS Micro service over a bare NATS connection until stop is called. */
export async function startMicroService(url: string, spec: MicroServiceSpec): Promise<{ stop: () => void }> {
  const { hostname, port } = new URL(url)
  const socket = connect(Number(port || 4222), hostname)
  const id = randomUUID().replaceAll('-', '').slice(0, 22)
  const version = spec.version ?? '1.0.0'
  const started = new Date().toISOString()
  const stats = new Map(spec.endpoints.map((e) => [e.name, { requests: 0, errors: 0, lastError: '' }]))
  const identity = { name: spec.name, id, version, metadata: {} }

  const info = () => ({
    ...identity,
    type: 'io.nats.micro.v1.info_response',
    description: spec.description ?? '',
    endpoints: spec.endpoints.map((e) => ({ name: e.name, subject: e.subject, queue_group: 'q', metadata: {} })),
  })
  const statistics = () => ({
    ...identity,
    type: 'io.nats.micro.v1.stats_response',
    started,
    endpoints: spec.endpoints.map((e) => {
      const s = stats.get(e.name)!
      return {
        name: e.name,
        subject: e.subject,
        queue_group: 'q',
        num_requests: s.requests,
        num_errors: s.errors,
        last_error: s.lastError,
        processing_time: s.requests * 1_000_000,
        average_processing_time: s.requests > 0 ? 1_000_000 : 0,
      }
    }),
  })

  const publish = (reply: string, data: string, headers: Record<string, string> = {}) => {
    const body = Buffer.from(data)
    const lines = Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`)
    if (lines.length === 0) {
      socket.write(Buffer.concat([Buffer.from(`PUB ${reply} ${body.length}\r\n`), body, Buffer.from('\r\n')]))
      return
    }
    const head = Buffer.from(`NATS/1.0\r\n${lines.join('')}\r\n`)
    const total = head.length + body.length
    socket.write(Buffer.concat([Buffer.from(`HPUB ${reply} ${head.length} ${total}\r\n`), head, body, Buffer.from('\r\n')]))
  }

  const onMessage = (sid: number, subject: string, reply: string, data: string) => {
    if (!reply) return
    if (sid === 1) return publish(reply, JSON.stringify(info()))
    if (sid === 2) return publish(reply, JSON.stringify(statistics()))
    const endpoint = spec.endpoints[sid - 3]
    const answer = endpoint.answer(data, subject)
    const s = stats.get(endpoint.name)!
    s.requests++
    if (!answer) return
    if (answer.error) {
      s.errors++
      s.lastError = `${answer.error.code}:${answer.error.message}`
      publish(reply, answer.data, { 'Nats-Service-Error': answer.error.message, 'Nats-Service-Error-Code': answer.error.code })
      return
    }
    publish(reply, answer.data)
  }

  await handshake(socket, onMessage)
  const subjects = ['$SRV.INFO', '$SRV.STATS', ...spec.endpoints.map((e) => e.subject)]
  socket.write(subjects.map((s, i) => `SUB ${s} ${i + 1}\r\n`).join('') + 'PING\r\n')
  await new Promise((resolve) => socket.once('data', resolve))
  return { stop: () => socket.destroy() }
}

type OnMessage = (sid: number, subject: string, reply: string, data: string) => void

function handshake(socket: Socket, onMessage: OnMessage): Promise<void> {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0)
    socket.on('error', reject)
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      for (;;) {
        const end = buffer.indexOf('\r\n')
        if (end < 0) return
        const [verb, ...args] = buffer.subarray(0, end).toString().split(' ')
        let next = end + 2
        if (verb === 'MSG' || verb === 'HMSG') {
          const total = Number(args.at(-1))
          if (buffer.length < next + total + 2) return
          const headerBytes = verb === 'HMSG' ? Number(args.at(-2)) : 0
          const reply = args.length === (verb === 'HMSG' ? 5 : 4) ? args[2] : ''
          onMessage(Number(args[1]), args[0], reply, buffer.subarray(next + headerBytes, next + total).toString())
          next += total + 2
        } else if (verb === 'INFO') {
          socket.write('CONNECT {"verbose":false,"pedantic":false,"headers":true,"name":"natscope-e2e-service"}\r\n')
          resolve()
        } else if (verb === 'PING') {
          socket.write('PONG\r\n')
        } else if (verb === '-ERR') {
          reject(new Error(args.join(' ')))
        }
        buffer = buffer.subarray(next)
      }
    })
  })
}
