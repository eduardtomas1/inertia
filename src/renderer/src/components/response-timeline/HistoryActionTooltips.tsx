import { useRef, useState, type ReactNode } from "react";
import { Tooltip, useTooltip } from "../Tooltip";

function iconAction(target: EventTarget | null): HTMLButtonElement | null {
  if (!(target instanceof Element)) return null;
  const button = target.closest<HTMLButtonElement>("button.history-turn-action");
  return button?.querySelector(":scope > svg") ? button : null;
}

export function HistoryActionTooltips({ children }: { children: ReactNode }): React.JSX.Element {
  const anchor = useRef<HTMLButtonElement | null>(null);
  const [label, setLabel] = useState("");
  const tooltip = useTooltip(anchor, {});
  const activate = (button: HTMLButtonElement): void => {
    anchor.current = button;
    setLabel(button.textContent?.trim() ?? "");
  };
  return (
    <span
      className="turn-meta-history"
      onPointerOver={(event) => {
        const button = iconAction(event.target);
        if (!button || (anchor.current === button && tooltip.open)) return;
        activate(button);
        tooltip.handlers.onPointerEnter(event as unknown as React.PointerEvent<HTMLButtonElement>);
      }}
      onPointerOut={(event) => {
        const button = iconAction(event.target);
        if (!button || (event.relatedTarget instanceof Node && button.contains(event.relatedTarget))) return;
        tooltip.handlers.onPointerLeave(event as unknown as React.PointerEvent<HTMLButtonElement>);
      }}
      onPointerDown={(event) => tooltip.handlers.onPointerDown(event as unknown as React.PointerEvent<HTMLButtonElement>)}
      onFocus={(event) => {
        const button = iconAction(event.target);
        if (!button) return;
        activate(button);
        tooltip.handlers.onFocus({ currentTarget: button } as unknown as React.FocusEvent<HTMLButtonElement>);
      }}
      onBlur={(event) => tooltip.handlers.onBlur(event as unknown as React.FocusEvent<HTMLButtonElement>)}
      onKeyDown={(event) => tooltip.handlers.onKeyDown(event as unknown as React.KeyboardEvent<HTMLButtonElement>)}
    >
      {children}
      {tooltip.layer && label !== "" && <Tooltip anchor={anchor} layer={tooltip.layer} label={label} />}
    </span>
  );
}
