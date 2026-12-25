import {
  MessageFetchPolicy,
  type MessageFetchPolicyInput,
} from '../value-objects/MessageFetchPolicy'
import {
  LiveSubscriptionPolicy,
  type LiveSubscriptionPolicyInput,
} from '../value-objects/LiveSubscriptionPolicy'
import {
  DisplayPreferences,
  type DisplayPreferencesInput,
} from '../value-objects/DisplayPreferences'
import {
  PublishPolicy,
  type PublishPolicyInput,
} from '../value-objects/PublishPolicy'
import {
  BehaviorPolicy,
  type BehaviorPolicyInput,
} from '../value-objects/BehaviorPolicy'

export interface UserSettingsApiDTO {
  messages?: MessageFetchPolicyInput | null
  live?: LiveSubscriptionPolicyInput | null
  display?: DisplayPreferencesInput | null
  publish?: PublishPolicyInput | null
  behavior?: BehaviorPolicyInput | null
}

// The settings to change; the server checks them.
export interface UserSettingsUpdate {
  messages?: MessageFetchPolicyInput
  live?: LiveSubscriptionPolicyInput
  display?: DisplayPreferencesInput
  publish?: PublishPolicyInput
  behavior?: BehaviorPolicyInput
}

/** All the settings of the user; every group knows its defaults. */
export class UserSettings {
  private constructor(
    readonly messages: MessageFetchPolicy,
    readonly live: LiveSubscriptionPolicy,
    readonly display: DisplayPreferences,
    readonly publish: PublishPolicy,
    readonly behavior: BehaviorPolicy,
  ) {}

  /** Builds from the API; missing fields fall back to the defaults. */
  static fromApi(dto: UserSettingsApiDTO): UserSettings {
    return new UserSettings(
      MessageFetchPolicy.fromPartial(dto.messages),
      LiveSubscriptionPolicy.fromPartial(dto.live),
      DisplayPreferences.fromPartial(dto.display),
      PublishPolicy.fromPartial(dto.publish),
      BehaviorPolicy.fromPartial(dto.behavior),
    )
  }

  static default(): UserSettings {
    return UserSettings.fromApi({})
  }
}
