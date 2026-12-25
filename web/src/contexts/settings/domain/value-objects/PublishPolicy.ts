import { ValueObject } from './ValueObject'

export interface PublishPolicyProps {
  publishTimeoutSec: number
}

export interface PublishPolicyInput {
  publishTimeoutSec?: number
}

const PUBLISH_POLICY_DEFAULTS: PublishPolicyProps = Object.freeze({
  publishTimeoutSec: 10,
})

export class PublishPolicy extends ValueObject<PublishPolicyProps> {
  static readonly DEFAULTS = PUBLISH_POLICY_DEFAULTS

  private constructor(props: PublishPolicyProps) {
    super(props)
  }

  get publishTimeoutSec(): number {
    return this.props.publishTimeoutSec
  }

  toObject(): PublishPolicyProps {
    return { ...this.props }
  }

  static default(): PublishPolicy {
    return new PublishPolicy({ ...PUBLISH_POLICY_DEFAULTS })
  }

  static fromPartial(input?: PublishPolicyInput | null): PublishPolicy {
    if (!input) return PublishPolicy.default()
    return new PublishPolicy({
      publishTimeoutSec: input.publishTimeoutSec ?? PUBLISH_POLICY_DEFAULTS.publishTimeoutSec,
    })
  }
}
