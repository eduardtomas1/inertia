import type { CSSProperties } from "react";
import { Check } from "lucide-react";

import { RovingRadioGroup, type RadioOption } from "./RovingRadioGroup";
import "./ColorSwatchGroup.css";

export interface ColorSwatch<T extends string> {
  id: T;
  label: string;
  style?: CSSProperties;
  variant?: "default" | "custom";
}

export function ColorSwatchGroup<T extends string>({ label, swatches, value, disabled = false, inactive = false, className, onChange }: {
  label: string;
  swatches: readonly ColorSwatch<T>[];
  value: T;
  disabled?: boolean;
  inactive?: boolean;
  className?: string;
  onChange: (value: T) => void;
}): React.JSX.Element {
  const options = swatches.map((swatch): RadioOption<T> => ({
    id: swatch.id,
    label: swatch.label,
    style: swatch.style,
    className: swatch.variant ? `project-swatch is-${swatch.variant}` : "project-swatch",
    content: (
      <span className="project-swatch-fill" aria-hidden="true">
        {swatch.variant !== "default" && swatch.id === value && <Check size={14} />}
      </span>
    ),
  }));
  return (
    <RovingRadioGroup
      label={label}
      options={options}
      value={value}
      disabled={disabled}
      inactive={inactive}
      className={className ? `project-swatches ${className}` : "project-swatches"}
      onChange={onChange}
    />
  );
}
