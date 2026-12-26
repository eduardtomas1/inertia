import type { CSSProperties, ReactNode } from "react";
import clsx from "clsx";
import { MousePointer2 } from "lucide-react";

import "./Vignette.css";

export type VignetteTone = "accent" | "amber" | "blue" | "green" | "rose" | "violet";
export type VignetteStatusState = "needs" | "working" | "done" | "idle";

function place(values: Record<`--vg-${string}`, string | number>): CSSProperties {
  return values as CSSProperties;
}

export function VignetteStage({
  name,
  scene,
  children,
}: {
  name: string;
  scene: string;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <div className={`vg-stage vg-${name}`} data-scene={scene} aria-hidden="true" inert>
      {children}
    </div>
  );
}

export function VignetteSurface({
  className,
  height,
  children,
}: {
  className?: string;
  height?: number;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <div
      className={clsx("vg-surface", className)}
      style={height === undefined ? undefined : place({ "--vg-height": `${height}px` })}
    >
      {children}
    </div>
  );
}

export function VignetteStatus({ state }: { state: VignetteStatusState }): React.JSX.Element {
  return <i className={`vg-status is-${state}`} />;
}

export function VignetteBadge({
  tone,
  children,
}: {
  tone: VignetteTone;
  children: ReactNode;
}): React.JSX.Element {
  return <span className={`vg-badge is-${tone}`}>{children}</span>;
}

export function VignetteRow({
  y,
  title,
  meta,
  detail,
  lead,
  member = false,
  last = false,
  hover = false,
  selected = false,
  lifted = false,
  hidden = false,
  strong = false,
  className,
}: {
  y?: number;
  title: ReactNode;
  meta?: ReactNode;
  detail?: ReactNode;
  lead?: ReactNode;
  member?: boolean;
  last?: boolean;
  hover?: boolean;
  selected?: boolean;
  lifted?: boolean;
  hidden?: boolean;
  strong?: boolean;
  className?: string;
}): React.JSX.Element {
  return (
    <div
      className={clsx("vg-row", className, {
        "is-placed": y !== undefined,
        "is-member": member,
        "is-last": last,
        "is-hover": hover,
        "is-selected": selected,
        "is-lifted": lifted,
        "is-hidden": hidden,
        "is-strong": strong,
      })}
      style={y === undefined ? undefined : place({ "--vg-y": `${y}px` })}
    >
      <span className="vg-row-line">
        {lead}
        <span className="vg-row-title">{title}</span>
        {meta !== undefined && <span className="vg-row-meta">{meta}</span>}
      </span>
      {detail !== undefined && <span className="vg-row-detail">{detail}</span>}
    </div>
  );
}

export function VignetteCount({ value }: { value: number }): React.JSX.Element {
  return (
    <span className="vg-count">
      <b key={value}>{value}</b>
    </span>
  );
}

export function VignetteChip({
  tone,
  active = false,
  dot = false,
  pressed = false,
  children,
}: {
  tone?: VignetteTone;
  active?: boolean;
  dot?: boolean;
  pressed?: boolean;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <span
      className={clsx("vg-chip", `is-${tone ?? "neutral"}`, {
        "is-active": active,
        "is-pressed": pressed,
      })}
    >
      {children}
      <i className={clsx("vg-chip-dot", dot && "is-shown")} />
    </span>
  );
}

export function VignettePill({
  icon,
  title,
  detail,
  shown = true,
  className,
  children,
}: {
  icon?: ReactNode;
  title?: ReactNode;
  detail?: ReactNode;
  shown?: boolean;
  className?: string;
  children?: ReactNode;
}): React.JSX.Element {
  return (
    <span className={clsx("vg-pill", className, shown && "is-shown")}>
      {icon}
      {title !== undefined && <b>{title}</b>}
      {detail !== undefined && <small>{detail}</small>}
      {children}
    </span>
  );
}

export function VignetteMeter({
  icon,
  label,
  percent,
  suffix,
  track = false,
  shown,
}: {
  icon: ReactNode;
  label: string;
  percent: number;
  suffix?: string;
  track?: boolean;
  shown: boolean;
}): React.JSX.Element {
  return (
    <span className={clsx("vg-meter", shown && "is-shown")}>
      {icon}
      <span className="vg-meter-label">{label}</span>
      {track && (
        <i className="vg-meter-track">
          <i style={place({ "--vg-fill": `${percent}%` })} />
        </i>
      )}
      <b>{percent}%</b>
      {suffix && <small>{suffix}</small>}
    </span>
  );
}

export function VignetteKey({
  pressed = false,
  children,
}: {
  pressed?: boolean;
  children: ReactNode;
}): React.JSX.Element {
  return <kbd className={clsx("vg-key", pressed && "is-pressed")}>{children}</kbd>;
}

export function VignettePointer({
  x,
  y,
  pressed = false,
}: {
  x: number;
  y: number;
  pressed?: boolean;
}): React.JSX.Element {
  return (
    <span
      className={clsx("vg-pointer", pressed && "is-pressed")}
      style={place({ "--vg-x": `${x}px`, "--vg-y": `${y}px` })}
    >
      <MousePointer2 size={16} />
    </span>
  );
}
