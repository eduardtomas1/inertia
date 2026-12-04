import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "./ComposerAboveSlot.css";

type AboveHostRegistrar = (host: HTMLElement | null) => void;

const ComposerAboveHostContext = createContext<AboveHostRegistrar | null>(null);

export function ComposerAboveSlot(): React.JSX.Element | null {
  const registerHost = useContext(ComposerAboveHostContext);
  return registerHost && <div className="composer-above-slot" ref={registerHost} />;
}

export function ComposerAboveHostProvider({
  register,
  children,
}: {
  register: AboveHostRegistrar;
  children: ReactNode;
}): React.JSX.Element {
  return <ComposerAboveHostContext.Provider value={register}>{children}</ComposerAboveHostContext.Provider>;
}

export function AboveComposer({
  host,
  children,
}: {
  host: HTMLElement | null;
  children: ReactNode;
}): React.JSX.Element {
  return host ? createPortal(children, host) : <>{children}</>;
}
