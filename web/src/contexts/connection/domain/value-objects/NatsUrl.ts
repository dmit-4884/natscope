import { ValueObject, Result } from '@/shared'

/** Validation errors for NatsUrl. */
export class NatsUrlValidationError extends Error {
  constructor(
    message: string,
    public readonly code: 'EMPTY' | 'INVALID_FORMAT' | 'INVALID_PORT'
  ) {
    super(message)
    this.name = 'NatsUrlValidationError'
  }
}

interface NatsUrlProps {
  value: string
  protocol: 'nats' | 'tls' | 'ws' | 'wss'
  host: string
  port: number
}

/** NATS server URL with protocol, host, and port. The scheme may be left out, and an IPv6 host stands in brackets. */
export class NatsUrl extends ValueObject<NatsUrlProps> {
  /** The ports nats.go dials for an address without one. */
  private static readonly DEFAULT_PORTS = { nats: 4222, tls: 4222, ws: 80, wss: 443 }
  private static readonly MAX_PORT = 65535
  private static readonly URL_PATTERN =
    /^(?:(nats|tls|ws|wss):\/\/)?(?:[^\s<>/@]*@)?(\[[0-9A-Fa-f:.]+\]|[^\s<>:/@[\]]+)(?::(\d{1,5}))?$/

  static create(value: string): Result<NatsUrl, NatsUrlValidationError> {
    const trimmed = value.trim()

    if (!trimmed) {
      return Result.err(
        new NatsUrlValidationError('URL cannot be empty', 'EMPTY')
      )
    }

    const match = NatsUrl.URL_PATTERN.exec(trimmed)
    if (!match) {
      return Result.err(
        new NatsUrlValidationError(
          'Enter a server as nats://host:port, host:port or nats://[::1]:4222',
          'INVALID_FORMAT'
        )
      )
    }

    const [, scheme = 'nats', host, portStr] = match
    const protocol = scheme as NatsUrlProps['protocol']
    const port = portStr ? parseInt(portStr, 10) : NatsUrl.DEFAULT_PORTS[protocol]
    if (port < 1 || port > NatsUrl.MAX_PORT) {
      return Result.err(new NatsUrlValidationError(`A port is a number from 1 to ${NatsUrl.MAX_PORT}`, 'INVALID_PORT'))
    }

    return Result.ok(
      new NatsUrl({
        value: trimmed,
        protocol,
        host,
        port,
      })
    )
  }

  static fromTrusted(value: string): NatsUrl {
    const match = NatsUrl.URL_PATTERN.exec(value)
    if (match) {
      const [, scheme = 'nats', host, portStr] = match
      const protocol = scheme as NatsUrlProps['protocol']
      return new NatsUrl({ value, protocol, host, port: portStr ? parseInt(portStr, 10) : NatsUrl.DEFAULT_PORTS[protocol] })
    }

    return new NatsUrl({
      value,
      protocol: 'nats',
      host: 'unknown',
      port: NatsUrl.DEFAULT_PORTS.nats,
    })
  }

  get value(): string {
    return this.props.value
  }

  get protocol(): string {
    return this.props.protocol
  }

  get host(): string {
    return this.props.host
  }

  get port(): number {
    return this.props.port
  }

  isSecure(): boolean {
    return this.props.protocol === 'tls' || this.props.protocol === 'wss'
  }

  isWebSocket(): boolean {
    return this.props.protocol === 'ws' || this.props.protocol === 'wss'
  }

  displayString(): string {
    return `${this.props.host}:${this.props.port}`
  }

  toString(): string {
    return this.props.value
  }
}
