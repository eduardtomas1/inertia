import { lazy, type ComponentType } from "react";

import { SurfaceBoundary } from "./SurfaceBoundary";
import type { SurfaceFailure } from "./surfaceFailure";

export function lazySurface<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
  failure: SurfaceFailure<Props>,
): (props: Props) => React.JSX.Element {
  let rejected = false;
  const attempt = (): ComponentType<Props> => lazy(() => load().catch((error: unknown) => {
    rejected = true;
    throw error;
  })) as ComponentType<Props>;
  let Current = attempt();
  const reload = (): void => {
    if (!rejected) return;
    rejected = false;
    Current = attempt();
  };
  function Surface(props: Props): React.JSX.Element {
    return <Current {...props} />;
  }
  return function LazySurface(props: Props): React.JSX.Element {
    return (
      <SurfaceBoundary onRetry={reload} failure={(retry) => failure(props, retry)}>
        <Surface {...props} />
      </SurfaceBoundary>
    );
  };
}
