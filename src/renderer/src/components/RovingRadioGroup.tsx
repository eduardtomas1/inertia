import { useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";

import { Tooltip, useTooltip } from "./Tooltip";

export interface RadioOption<T extends string> { id: T; label: string; content: ReactNode; style?: CSSProperties; className?: string }

const NEXT_KEYS = new Set(["ArrowRight", "ArrowDown"]);
const PREVIOUS_KEYS = new Set(["ArrowLeft", "ArrowUp"]);

function RovingRadio<T extends string>({ option, checked, focusable, disabled, inactive, register, onPick }: {
  option: RadioOption<T>;
  checked: boolean;
  focusable: boolean;
  disabled: boolean;
  inactive: boolean;
  register: (id: T, node: HTMLButtonElement | null) => void;
  onPick: () => void;
}): React.JSX.Element {
  const button = useRef<HTMLButtonElement | null>(null);
  const tooltip = useTooltip(button, {});
  const named = typeof option.content !== "string";
  return <>
    <button type="button" role="radio" aria-checked={checked} aria-label={option.label} data-radio-id={option.id}
      disabled={disabled} aria-disabled={inactive || undefined} tabIndex={focusable ? 0 : -1} style={option.style} className={option.className}
      ref={(node) => { button.current = node; register(option.id, node); }}
      {...(named ? tooltip.handlers : {})}
      onClick={onPick}>{option.content}</button>
    {named && tooltip.layer && <Tooltip anchor={button} layer={tooltip.layer} label={option.label} />}
  </>;
}

export function RovingRadioGroup<T extends string>({ label, options, value, disabled = false, inactive = false, className, onChange }: {
  label: string;
  options: readonly RadioOption<T>[];
  value: T;
  disabled?: boolean;
  inactive?: boolean;
  className?: string;
  onChange: (value: T) => void;
}): React.JSX.Element {
  const buttons = useRef(new Map<T, HTMLButtonElement>());
  const focusable = options.some((option) => option.id === value) ? value : options[0]?.id;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const index = options.findIndex((option) => option.id === (event.target as HTMLElement).dataset.radioId);
    if (index < 0 || disabled) return;
    const target = NEXT_KEYS.has(event.key) ? options[(index + 1) % options.length]
      : PREVIOUS_KEYS.has(event.key) ? options[(index - 1 + options.length) % options.length]
        : event.key === "Home" ? options[0] : event.key === "End" ? options.at(-1) : undefined;
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    if (inactive) return;
    buttons.current.get(target.id)?.focus();
    if (target.id !== value) onChange(target.id);
  };
  return <div role="radiogroup" aria-label={label} aria-disabled={disabled || inactive || undefined} className={className} onKeyDown={onKeyDown}>
    {options.map((option) => <RovingRadio key={option.id} option={option} checked={option.id === value} focusable={option.id === focusable}
      disabled={disabled} inactive={inactive}
      register={(id, node) => { if (node) buttons.current.set(id, node); else buttons.current.delete(id); }}
      onPick={() => { if (!inactive && option.id !== value) onChange(option.id); }} />)}
  </div>;
}
