import type { CSSProperties, ReactNode } from "react";
import clsx from "clsx";
import { MousePointer2 } from "lucide-react";

import "./Vignette.css";

export interface VignettePoint {
  x: number;
  y: number;
  pressed?: boolean;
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

export function VignettePointer({ x, y, pressed = false }: VignettePoint): React.JSX.Element {
  return (
    <span
      className={clsx("vg-pointer", pressed && "is-pressed")}
      style={{ "--vg-x": `${x}px`, "--vg-y": `${y}px` } as CSSProperties}
    >
      <MousePointer2 size={16} />
    </span>
  );
}
