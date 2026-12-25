/** A group of settings that nobody changes in place. */
export abstract class ValueObject<T extends object> {
  protected readonly props: Readonly<T>

  protected constructor(props: T) {
    this.props = Object.freeze({ ...props })
  }
}
