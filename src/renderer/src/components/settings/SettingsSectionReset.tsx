import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";

import { defaultSettings, type AppSettings, type AppSettingsUpdate } from "@shared/contracts/app";
import { structurallyEqual } from "../../utils/structuralEquality";
import type { SettingsResetKey, SettingsSectionReset } from "../settingsSections";
import { SettingStatus } from "./SettingsLayout";
import { useSettingAction } from "./useSettingAction";

const RESET_DEFAULTS: AppSettings = {
  ...defaultSettings,
  lightColorTheme: defaultSettings.colorTheme,
  darkColorTheme: defaultSettings.colorTheme,
  lightCustomColor: null,
  darkCustomColor: null,
};

function effectiveSetting(settings: AppSettings, key: SettingsResetKey): unknown {
  if (key === "lightColorTheme" || key === "darkColorTheme") return settings[key] ?? settings.colorTheme;
  return settings[key] ?? null;
}

export function sectionResetUpdate(reset: SettingsSectionReset): AppSettingsUpdate {
  return Object.fromEntries(reset.keys.map((key) => [key, structuredClone(RESET_DEFAULTS[key])])) as AppSettingsUpdate;
}

export function sectionAtDefaults(reset: SettingsSectionReset, settings: AppSettings): boolean {
  return reset.keys.every((key) => structurallyEqual(effectiveSetting(settings, key), effectiveSetting(RESET_DEFAULTS, key)));
}

export function SettingsSectionResetAction({
  reset,
  sectionLabel,
  settings,
  disabled,
  onUpdate,
}: {
  reset: SettingsSectionReset;
  sectionLabel: string;
  settings: AppSettings;
  disabled: boolean;
  onUpdate: (settings: AppSettingsUpdate) => Promise<void>;
}): React.JSX.Element {
  const action = useSettingAction();
  const confirmId = useId();
  const [confirming, setConfirming] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const atDefaults = sectionAtDefaults(reset, settings);
  const confirmFirst = settings.confirmDestructiveActions;
  useLayoutEffect(() => {
    if (confirming) cancel.current?.focus();
  }, [confirming]);
  useEffect(() => {
    if (!confirming) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && anchor.current?.contains(event.target)) return;
      setConfirming(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [confirming]);
  const close = (): void => {
    setConfirming(false);
    trigger.current?.focus();
  };
  const restore = (): void => {
    if (action.busy) return;
    close();
    void action.run(() => onUpdate(sectionResetUpdate(reset)), { exclusive: true, success: "Defaults restored." });
  };
  const unavailable = atDefaults || action.busy;
  return (
    <div
      className="settings-section-reset"
      ref={anchor}
      onBlur={(event) => {
        if (!confirming) return;
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setConfirming(false);
      }}
    >
      <SettingStatus notice={action.notice} />
      <button
        ref={trigger}
        type="button"
        className="subtle-button settings-section-reset-trigger"
        disabled={disabled}
        aria-disabled={unavailable || undefined}
        aria-expanded={confirmFirst ? confirming : undefined}
        aria-controls={confirmFirst && confirming ? confirmId : undefined}
        title={atDefaults ? `${sectionLabel} already uses the defaults` : undefined}
        onClick={() => {
          if (unavailable) return;
          if (confirmFirst) setConfirming(!confirming);
          else restore();
        }}
      >
        <RotateCcw size={14} aria-hidden="true" />
        <span>{reset.label}</span>
      </button>
      {confirming && (
        <div
          id={confirmId}
          className="header-popover settings-section-reset-confirm"
          role="group"
          aria-label={`Confirm ${reset.label.toLowerCase()}`}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            close();
          }}
        >
          <strong>{reset.label}?</strong>
          <small>Only {sectionLabel} settings change. Other settings stay as they are.</small>
          <div>
            <button ref={cancel} type="button" className="secondary-button" onClick={close}>Cancel</button>
            <button type="button" className="secondary-button is-danger" disabled={disabled} onClick={restore}>Restore</button>
          </div>
        </div>
      )}
    </div>
  );
}
