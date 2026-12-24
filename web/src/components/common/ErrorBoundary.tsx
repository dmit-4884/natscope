import { Component, type ErrorInfo, type ReactNode } from 'react'
import { ErrorPage } from './ErrorPage'
import { forgetFailedParts } from './lazyPage'

interface Props {
  children: ReactNode
  /** A new value, such as the address of another page, gives the children another try. */
  resetKey?: string
}

interface State {
  error: unknown
  resetKey?: string
}

/** Shows an error of its children in their place; what stands around it keeps working. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: undefined, resetKey: this.props.resetKey }

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error ?? new Error('Unknown error') }
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.resetKey ? null : { error: undefined, resetKey: props.resetKey }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('A part of the page failed:', error, info)
  }

  componentDidUpdate(props: Props) {
    if (props.resetKey !== this.props.resetKey) forgetFailedParts()
  }

  retry = () => {
    forgetFailedParts()
    this.setState({ error: undefined })
  }

  render() {
    if (this.state.error === undefined) return this.props.children
    return <ErrorPage error={this.state.error} onRetry={this.retry} />
  }
}
