import { CircleAlert } from "lucide-react";
import { StatusAction, StatusItem } from "../status-surface/StatusSurface";
import type { SurfaceFailure } from "../surfaceFailure";

export function ComposerSurfaceFailure({ name, onRetry }: { name: string; onRetry: () => void }): React.JSX.Element {
  return (
    <StatusItem
      id={`composer-surface:${name}`}
      kind="notice"
      tone="attention"
      icon={<CircleAlert size={16} />}
      title={`${name} could not be loaded`}
      actions={<StatusAction emphasis="primary" onClick={onRetry}>Retry</StatusAction>}
      attributes={{ "data-composer-surface-failure": name }}
    />
  );
}

export function failedComposerSurface<Props extends object = object>(
  name: string,
  wanted: (props: Props) => boolean = () => true,
): SurfaceFailure<Props> {
  return (props, retry) => wanted(props) ? <ComposerSurfaceFailure name={name} onRetry={retry} /> : null;
}
