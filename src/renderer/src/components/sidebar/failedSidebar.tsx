import { useMediaQuery } from "../../hooks/useMediaQuery";
import { SurfaceFailureNotice, type SurfaceFailure } from "../surfaceFailure";

function SidebarFailure({ open, onRetry }: { open: boolean; onRetry: () => void }): React.JSX.Element {
  const hidden = useMediaQuery("(max-width: 760px)") && !open;
  return (
    <aside
      className={`sidebar${open ? " is-open" : ""}`}
      aria-label="Project navigation"
      aria-hidden={hidden ? true : undefined}
      inert={hidden ? true : undefined}
    >
      <SurfaceFailureNotice name="The sidebar" onRetry={onRetry} />
    </aside>
  );
}

export const failedSidebar: SurfaceFailure<{ open: boolean }> = ({ open }, retry) => (
  <SidebarFailure open={open} onRetry={retry} />
);
