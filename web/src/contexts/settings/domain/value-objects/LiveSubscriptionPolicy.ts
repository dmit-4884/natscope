import { ValueObject } from './ValueObject'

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

  static default(): LiveSubscriptionPolicy {
    return new LiveSubscriptionPolicy({ ...LIVE_SUBSCRIPTION_POLICY_DEFAULTS })
  }

  static fromPartial(input?: LiveSubscriptionPolicyInput | null): LiveSubscriptionPolicy {
    return new LiveSubscriptionPolicy({ maxDisplayRate: input?.maxDisplayRate ?? LIVE_SUBSCRIPTION_POLICY_DEFAULTS.maxDisplayRate })
  }
}
