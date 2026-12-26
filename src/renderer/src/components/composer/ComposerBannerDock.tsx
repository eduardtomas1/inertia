import type { ReactNode } from "react";
import "./ComposerBannerDock.css";

export function ComposerBannerDock({ children }: { children?: ReactNode }): React.JSX.Element {
  return <div className="composer-banner-dock" data-composer-banner-dock="">{children}</div>;
}
