import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { SettingsSection } from "../lib/settingsTarget";
import { loadAvailableEditors } from "../hooks/useAvailableEditors";
import { useLoadedSurface } from "../hooks/useLoadedSurface";
import { failedNotice } from "./surfaceFailure";
import { structurallyEqual } from "../utils/structuralEquality";
import { SettingsIndex } from "./settings/SettingsIndex";
import { SettingsPage } from "./settings/SettingsLayout";
import { SettingsSectionResetAction } from "./settings/SettingsSectionReset";
import { SettingsSectionFallback } from "./settings/SettingsSectionFallback";
import { SurfaceHelpButton } from "./SurfaceHelpButton";
import { chosenProjectId, type SettingsSectionMemory } from "./settings/sectionMemory";
import type { SettingsSectionContext, SettingsViewProps } from "./settings/settingsTypes";
import {
  settingsSectionDefinition,
  SETTINGS_SECTIONS,
  type SettingsSectionDefinition,
} from "./settingsSections";
import { modalIsOpen } from "../utils/modalIsOpen";
import { isProjectSettingsRow, type SettingsRowMetadata } from "./settingsRows";
import "./SettingsView.css";

type PropRecord = Record<string, unknown>;

const IDENTITY_PROPS = new Set(["target"]);
const TYPING = 'input, textarea, select, [contenteditable="true"], [role="textbox"]';
const FOCUSABLE = "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex]:not([tabindex=\"-1\"])";

function useStableSettingsProps(props: SettingsViewProps): SettingsViewProps {
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const proxies = useRef(new Map<string, (...args: unknown[]) => unknown>());
  const stable = useRef<PropRecord | null>(null);
  const previous = stable.current;
  const next: PropRecord = {};
  let changed = previous === null || Object.keys(previous).length !== Object.keys(props).length;
  for (const [key, value] of Object.entries(props)) {
    let kept: unknown = value;
    if (typeof value === "function") {
      let proxy = proxies.current.get(key);
      if (!proxy) {
        proxy = (...args: unknown[]) => ((latest.current as unknown as PropRecord)[key] as (...args: unknown[]) => unknown)(...args);
        proxies.current.set(key, proxy);
      }
      kept = proxy;
    } else if (previous && key in previous && !IDENTITY_PROPS.has(key) && structurallyEqual(previous[key], value)) {
      kept = previous[key];
    }
    next[key] = kept;
    if (!previous || previous[key] !== kept) changed = true;
  }
  if (changed) stable.current = next;
  return stable.current as unknown as SettingsViewProps;
}

function focusIfShown(element: HTMLElement): boolean {
  if (!element.checkVisibility()) return false;
  element.focus();
  return document.activeElement === element;
}

function focusRowControl(row: HTMLElement): boolean {
  return [...row.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => element.tabIndex >= 0).some(focusIfShown);
}

function focusSettingRow(row: HTMLElement, heading: HTMLElement | null): MutationObserver | null {
  for (let details = row.closest("details"); details; details = details.parentElement?.closest("details") ?? null) {
    details.open = true;
  }
  row.scrollIntoView?.({ block: "center" });
  if (focusRowControl(row)) return null;
  if (row.checkVisibility()) row.tabIndex = -1;
  if (!focusIfShown(row)) {
    heading?.focus();
    return null;
  }
  const observer = new MutationObserver(() => {
    if (document.activeElement !== row || focusRowControl(row)) observer.disconnect();
  });
  observer.observe(row, { childList: true, subtree: true });
  return observer;
}

function SettingsSectionHost({
  definition,
  context,
  onReady,
}: {
  definition: SettingsSectionDefinition;
  context: SettingsSectionContext;
  onReady: () => void;
}): React.JSX.Element {
  const Section = useLoadedSurface(definition.load, true, failedNotice("This settings page"));
  useEffect(() => {
    if (Section) onReady();
  });
  return Section
    ? <Section key={definition.instanceKey?.(context)} {...definition.select(context)} />
    : <SettingsSectionFallback />;
}

const SettingsShell = memo(function SettingsShell({
  target = null,
  onNavigate,
  ...view
}: SettingsViewProps): React.JSX.Element {
  const section = target?.section ?? null;
  const rootRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const [memory] = useState<SettingsSectionMemory>(() => new Map());
  const pendingAnchor = useRef<string | null>(null);
  const settlingRow = useRef<MutationObserver | null>(null);
  const indexFocus = useRef<SettingsSection | null>(null);
  const newSearch = useRef(false);
  useEffect(() => {
    void loadAvailableEditors(true);
    return () => settlingRow.current?.disconnect();
  }, []);
  const resolveFocus = useCallback(() => {
    const anchor = pendingAnchor.current;
    if (!anchor) return;
    pendingAnchor.current = null;
    const row = [...rootRef.current?.querySelectorAll<HTMLElement>("[data-setting-id]") ?? []]
      .find((element) => element.dataset.settingId === anchor);
    if (row) settlingRow.current = focusSettingRow(row, headingRef.current);
    else headingRef.current?.focus();
  }, []);
  const focusSearch = useCallback(() => {
    searchRef.current?.focus();
    if (newSearch.current) searchRef.current?.select();
    newSearch.current = false;
  }, []);
  useLayoutEffect(() => {
    settlingRow.current?.disconnect();
    settlingRow.current = null;
    pendingAnchor.current = target?.anchor ?? null;
    if (target) {
      indexFocus.current = target.section;
      if (!target.anchor) headingRef.current?.focus();
      return;
    }
    const row = indexFocus.current
      ? listRef.current?.querySelector<HTMLElement>(`[data-settings-section="${indexFocus.current}"]`)
      : null;
    indexFocus.current = null;
    if (row) row.focus();
    else focusSearch();
  }, [focusSearch, target]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "/" || event.defaultPrevented || event.isComposing) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (modalIsOpen()) return;
      const origin = event.target instanceof Element ? event.target : null;
      if (!origin || origin.closest(TYPING)) return;
      if (origin !== document.body && !rootRef.current?.contains(origin)) return;
      event.preventDefault();
      newSearch.current = true;
      if (section === null) {
        focusSearch();
        return;
      }
      indexFocus.current = null;
      onNavigate?.(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focusSearch, onNavigate, section]);
  const regularProjects = useMemo(
    () => view.projects.filter(({ workspaceKind }) => workspaceKind !== "scratch"),
    [view.projects],
  );
  const hasProjects = regularProjects.length > 0;
  const searchSections = useMemo(
    () => hasProjects ? SETTINGS_SECTIONS : SETTINGS_SECTIONS.map((item) => ({ ...item, rows: item.rows.filter((row) => !isProjectSettingsRow(row)) })),
    [hasProjects],
  );
  const openRow = useCallback((row: SettingsRowMetadata) => {
    const remembered = chosenProjectId(memory, null);
    const projectId = !isProjectSettingsRow(row) ? undefined
      : regularProjects.some(({ id }) => id === remembered) ? remembered
        : regularProjects[0]?.id;
    onNavigate?.({ section: row.sectionId, anchor: row.id, ...(projectId ? { projectId } : {}) });
  }, [memory, onNavigate, regularProjects]);
  const openSection = useCallback((next: SettingsSection) => onNavigate?.({ section: next }), [onNavigate]);
  const showIndex = useCallback(() => onNavigate?.(null), [onNavigate]);
  const definition = section ? settingsSectionDefinition(section) : null;
  const context: SettingsSectionContext = {
    ...view,
    target,
    regularProjects,
    memory,
  };
  return (
    <main ref={rootRef} className="settings-view" aria-label="Settings">
      {definition ? (
        <SettingsPage
          key={definition.id}
          title={definition.label}
          headingRef={headingRef}
          className={definition.contentClassName}
          onBack={showIndex}
          action={(definition.reset || definition.help) && <>
            {definition.help && <SurfaceHelpButton surface={definition.help} />}
            {definition.reset && (
              <SettingsSectionResetAction
                reset={definition.reset}
                sectionLabel={definition.label}
                settings={view.settings}
                disabled={view.disabled}
                onUpdate={view.onUpdate}
              />
            )}
          </>}
        >
          <SettingsSectionHost definition={definition} context={context} onReady={resolveFocus} />
        </SettingsPage>
      ) : (
        <SettingsIndex
          context={context}
          searchSections={searchSections}
          searchRef={searchRef}
          listRef={listRef}
          onOpenSection={openSection}
          onOpenRow={openRow}
        />
      )}
    </main>
  );
});

export function SettingsView(props: SettingsViewProps): React.JSX.Element {
  return <SettingsShell {...useStableSettingsProps(props)} />;
}
