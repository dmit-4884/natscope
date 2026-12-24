import { ValueObject, Result, DomainError } from '@/shared'

export interface LiveSubscriptionPolicyProps {
  /** Messages per second a live view shows; 0 is no limit. */
  maxDisplayRate: number
}

export type LiveSubscriptionPolicyInput = Partial<LiveSubscriptionPolicyProps>

const LIVE_SUBSCRIPTION_POLICY_DEFAULTS: LiveSubscriptionPolicyProps = Object.freeze({
  maxDisplayRate: 0,
})

export class LiveSubscriptionPolicy extends ValueObject<LiveSubscriptionPolicyProps> {
  static readonly DEFAULTS = LIVE_SUBSCRIPTION_POLICY_DEFAULTS

  private constructor(props: LiveSubscriptionPolicyProps) {
    super(props)
  }

  get maxDisplayRate(): number {
    return this.props.maxDisplayRate
  }

  toObject(): LiveSubscriptionPolicyProps {
    return { ...this.props }
  }

  merge(patch: LiveSubscriptionPolicyInput): Result<LiveSubscriptionPolicy, DomainError> {
    return LiveSubscriptionPolicy.create({ maxDisplayRate: patch.maxDisplayRate ?? this.props.maxDisplayRate })
  }

  static default(): LiveSubscriptionPolicy {
    return new LiveSubscriptionPolicy({ ...LIVE_SUBSCRIPTION_POLICY_DEFAULTS })
  }

  static create(input: LiveSubscriptionPolicyInput): Result<LiveSubscriptionPolicy, DomainError> {
    const next: LiveSubscriptionPolicyProps = { ...LIVE_SUBSCRIPTION_POLICY_DEFAULTS, ...input }
    if (!Number.isInteger(next.maxDisplayRate) || next.maxDisplayRate < 0 || next.maxDisplayRate > 10_000) {
      return Result.err(DomainError.validation('maxDisplayRate must be an integer in [0, 10000]', 'maxDisplayRate'))
    }
    return Result.ok(new LiveSubscriptionPolicy(next))
  }

  static fromPartial(input?: LiveSubscriptionPolicyInput | null): LiveSubscriptionPolicy {
    return new LiveSubscriptionPolicy({ maxDisplayRate: input?.maxDisplayRate ?? LIVE_SUBSCRIPTION_POLICY_DEFAULTS.maxDisplayRate })
  }
}
