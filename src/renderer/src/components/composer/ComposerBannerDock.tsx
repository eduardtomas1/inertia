import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "./ComposerBannerDock.css";

type BannerHostRegistrar = (host: HTMLElement | null) => void;

const ComposerBannerHostContext = createContext<BannerHostRegistrar | null>(null);

export function ComposerBannerDock({ children }: { children?: ReactNode }): React.JSX.Element {
  const registerHost = useContext(ComposerBannerHostContext);
  return (
    <div className="composer-banner-dock" data-composer-banner-dock="">
      {registerHost && <div className="composer-banner-slot" ref={registerHost} />}
      {children}
    </div>
  );
}

export function useComposerBannerHost(): [HTMLElement | null, BannerHostRegistrar] {
  return useState<HTMLElement | null>(null);
}

export function ComposerBannerHostProvider({
  register,
  children,
}: {
  register: BannerHostRegistrar;
  children: ReactNode;
}): React.JSX.Element {
  return <ComposerBannerHostContext.Provider value={register}>{children}</ComposerBannerHostContext.Provider>;
}

export function WorkspaceComposerBanners({
  host,
  children,
}: {
  host: HTMLElement | null;
  children: ReactNode;
}): React.JSX.Element {
  if (host) return createPortal(children, host);
  return <div className="composer-banner-dock is-detached" data-composer-banner-dock="">{children}</div>;
}
