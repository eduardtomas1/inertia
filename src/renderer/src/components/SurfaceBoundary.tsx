import { Component, type ReactNode } from "react";

interface SurfaceBoundaryProps {
  children: ReactNode;
  failure: (retry: () => void) => ReactNode;
  onRetry?: () => void;
  resetKey?: unknown;
}

interface SurfaceBoundaryState {
  failed: boolean;
  resetKey: unknown;
}

export class SurfaceBoundary extends Component<SurfaceBoundaryProps, SurfaceBoundaryState> {
  state = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<SurfaceBoundaryState> {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    props: SurfaceBoundaryProps,
    state: SurfaceBoundaryState,
  ): SurfaceBoundaryState | null {
    return props.resetKey === state.resetKey ? null : { failed: false, resetKey: props.resetKey };
  }

  componentWillUnmount(): void {
    if (this.state.failed) this.props.onRetry?.();
  }

  private readonly retry = (): void => {
    this.props.onRetry?.();
    this.setState({ failed: false });
  };

  render(): ReactNode {
    return this.state.failed ? this.props.failure(this.retry) : this.props.children;
  }
}
