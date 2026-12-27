import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { Pipette } from "lucide-react";
import {
  normalizeProjectHexColor,
  PROJECT_COLOR_EMPHASES,
  PROJECT_COLOR_EMPHASIS_LABELS,
  PROJECT_COLOR_NAMES,
  PROJECT_COLOR_PALETTE,
  type ProjectColor,
  type ProjectColorEmphasis,
  type ProjectColorName,
} from "@shared/project-colors";
import { PROJECT_ICON_NAMES } from "@shared/project-icons";
import { defaultProjectPreferences } from "@shared/project-preference-defaults";
import type { ProjectPreferences } from "@shared/project-preferences";
import { ColorSwatchGroup, type ColorSwatch } from "./ColorSwatchGroup";
import { ProjectIcon, projectTintStyle } from "./ProjectIcon";
import { RovingRadioGroup } from "./RovingRadioGroup";
import { Tooltip, useTooltip } from "./Tooltip";
import { useProjectColorRevision } from "../lib/projectColorTints";
import "./ProjectAppearanceControls.css";

type ColorChoice = "default" | "custom" | ProjectColorName;

function useRememberedValue(current: string | null): string | null {
  const [remembered, setRemembered] = useState(current);
  if (current !== null && current !== remembered) setRemembered(current);
  return current ?? remembered;
}

function swatchStyle(color: ProjectColor): CSSProperties | undefined {
  return projectTintStyle({ preferences: { ...defaultProjectPreferences(), color } });
}

export function ProjectColorPicker({ value, disabled = false, inactive = false, onChange }: {
  value: ProjectColor | null;
  disabled?: boolean;
  inactive?: boolean;
  onChange: (color: ProjectColor | null) => void;
}): React.JSX.Element {
  useProjectColorRevision();
  const hexId = useId();
  const colorInput = useRef<HTMLInputElement>(null);
  const well = useRef<HTMLLabelElement>(null);
  const wellTooltip = useTooltip(well, {});
  const customValue = value?.kind === "custom" ? value.value : null;
  const rememberedCustom = useRememberedValue(customValue);
  const [draft, setDraft] = useState(customValue ?? "");
  const [dirty, setDirty] = useState(false);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    if (!customValue) return;
    setDraft(customValue);
    setDirty(false);
    setInvalid(false);
    if (colorInput.current) colorInput.current.value = customValue;
  }, [customValue]);
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  useEffect(() => {
    const input = colorInput.current;
    if (!input) return;
    const commit = (): void => {
      const next = normalizeProjectHexColor(input.value);
      if (next && input.getAttribute("aria-disabled") !== "true") onChangeRef.current({ kind: "custom", value: next });
    };
    input.addEventListener("change", commit);
    return () => input.removeEventListener("change", commit);
  }, []);
  const swatches: ColorSwatch<ColorChoice>[] = [
    { id: "default", label: "Default", variant: "default" },
    ...PROJECT_COLOR_NAMES.map((name): ColorSwatch<ColorChoice> => ({
      id: name, label: PROJECT_COLOR_PALETTE[name].label, style: swatchStyle({ kind: "palette", name }),
    })),
    ...(rememberedCustom ? [{ id: "custom" as const, label: `Custom ${rememberedCustom}`, variant: "custom" as const,
      style: swatchStyle({ kind: "custom", value: rememberedCustom }) }] : []),
  ];
  const selected: ColorChoice = !value ? "default" : value.kind === "palette" ? value.name : "custom";
  const applyDraft = (): void => {
    if (inactive) return;
    const next = normalizeProjectHexColor(draft);
    setInvalid(!next);
    if (!next) return;
    setDirty(false);
    if (next !== customValue) onChange({ kind: "custom", value: next });
  };
  return <div className="project-color-picker">
    <ColorSwatchGroup label="Project colour" swatches={swatches} value={selected} disabled={disabled} inactive={inactive}
      onChange={(choice) => {
        if (choice === "default") onChange(null);
        else if (choice === "custom") { if (rememberedCustom) onChange({ kind: "custom", value: rememberedCustom }); }
        else onChange({ kind: "palette", name: choice });
      }} />
    <div className="project-color-custom">
      <label ref={well} className="project-color-well" {...wellTooltip.handlers}>
        <Pipette size={14} aria-hidden="true" />
        <input ref={colorInput} type="color" aria-label="Pick a custom colour" disabled={disabled} aria-disabled={inactive || undefined}
          defaultValue={customValue ?? "#6f76d9"} />
      </label>
      {wellTooltip.layer && <Tooltip anchor={well} layer={wellTooltip.layer} label="Pick a custom colour" />}
      <input className="project-color-hex" aria-label="Custom colour hex value" placeholder="#RRGGBB" spellCheck={false}
        autoComplete="off" maxLength={7} disabled={disabled} readOnly={inactive} aria-disabled={inactive || undefined} value={draft} aria-invalid={invalid || undefined}
        aria-describedby={invalid ? hexId : undefined}
        onChange={(event) => { setDraft(event.target.value); setDirty(true); setInvalid(false); }}
        onBlur={() => { if (dirty && draft.trim()) applyDraft(); }}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); applyDraft(); } }} />
      {invalid && <span id={hexId} className="project-color-error" role="alert">Use a hex colour such as #3a86ff.</span>}
    </div>
  </div>;
}

export function ProjectEmphasisPicker({ value, disabled = false, inactive = false, onChange }: {
  value: ProjectColorEmphasis;
  disabled?: boolean;
  inactive?: boolean;
  onChange: (value: ProjectColorEmphasis) => void;
}): React.JSX.Element {
  return <RovingRadioGroup label="Colour shows on" value={value} disabled={disabled} inactive={inactive} className="project-emphasis-picker" onChange={onChange}
    options={PROJECT_COLOR_EMPHASES.map((emphasis) => ({ id: emphasis, label: PROJECT_COLOR_EMPHASIS_LABELS[emphasis],
      content: PROJECT_COLOR_EMPHASIS_LABELS[emphasis], className: "project-emphasis-option" }))} />;
}

export function ProjectIconPicker({ preferences, onChange }: {
  preferences: ProjectPreferences;
  onChange: (icon: ProjectPreferences["icon"]) => void;
}): React.JSX.Element {
  const image = useRememberedValue(preferences.icon?.kind === "image" ? preferences.icon.data : null);
  const value = preferences.icon?.kind === "image" ? "image" : preferences.icon?.kind === "symbol" ? preferences.icon.name : "folder";
  const preview = (icon: ProjectPreferences["icon"]): React.JSX.Element =>
    <ProjectIcon project={{ preferences: { ...preferences, icon } }} size={16} />;
  return <RovingRadioGroup label="Project icon" value={value} className="project-icon-choices"
    onChange={(choice) => onChange(choice === "image" ? image ? { kind: "image", data: image } : null : { kind: "symbol", name: choice as typeof PROJECT_ICON_NAMES[number] })}
    options={[
      ...PROJECT_ICON_NAMES.map((name) => ({ id: name, label: `${name} icon`, content: preview({ kind: "symbol", name }), className: "project-icon-choice" })),
      ...(image ? [{ id: "image", label: "Imported image", content: preview({ kind: "image", data: image }), className: "project-icon-choice" }] : []),
    ]} />;
}
