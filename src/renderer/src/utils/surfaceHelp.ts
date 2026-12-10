import { useSyncExternalStore } from "react";

/**
 * Surfaces with a help button, in the order Settings lists them. A button is
 * shown by default where the surface can do something destructive or
 * irreversible (commit, push, publish, remove, clear) and hidden elsewhere;
 * the user's own choice always wins.
 */
export const SURFACE_HELP = [
  { id: "ship", label: "Review and ship", shownByDefault: true },
  { id: "report", label: "Report an issue", shownByDefault: true },
  { id: "projects", label: "Projects", shownByDefault: true },
  { id: "diagnostics", label: "Diagnostics", shownByDefault: true },
  { id: "duo", label: "Duo", shownByDefault: false },
  { id: "split", label: "Split view", shownByDefault: false },
] as const;

export type SurfaceHelpId = typeof SURFACE_HELP[number]["id"];
type SurfaceHelpChoices = Partial<Record<SurfaceHelpId, boolean>>;

export const SURFACE_HELP_STORAGE_KEY = "inertia:surface-help:v1";
const listeners = new Set<() => void>();
let unstored: SurfaceHelpChoices | null = null;
let parsed: { raw: string | null; choices: SurfaceHelpChoices } = { raw: null, choices: {} };

/** Keeps only known surfaces with boolean choices; anything else reads as the default. */
export function parseSurfaceHelpChoices(raw: string | null): SurfaceHelpChoices {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const choices: SurfaceHelpChoices = {};
    for (const { id } of SURFACE_HELP) {
      const choice = (value as Record<string, unknown>)[id];
      if (typeof choice === "boolean") choices[id] = choice;
    }
    return choices;
  } catch {
    return {};
  }
}

export function surfaceHelpShown(choices: SurfaceHelpChoices, id: SurfaceHelpId): boolean {
  return choices[id] ?? SURFACE_HELP.find((surface) => surface.id === id)!.shownByDefault;
}

function storedChoices(): SurfaceHelpChoices {
  if (unstored) return unstored;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(SURFACE_HELP_STORAGE_KEY);
  } catch {
    return {};
  }
  if (raw !== parsed.raw) parsed = { raw, choices: parseSurfaceHelpChoices(raw) };
  return parsed.choices;
}

function subscribe(listener: () => void): () => void {
  const onStorage = (event: StorageEvent): void => {
    if (event.key !== null && event.key !== SURFACE_HELP_STORAGE_KEY) return;
    unstored = null;
    listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The stored object as written, so choices for surfaces this version does not know survive a write. */
function storedObject(): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(SURFACE_HELP_STORAGE_KEY) ?? "null");
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** Stores the choice for every window; keeps it for this session when storage is unavailable. */
export function setSurfaceHelpShown(id: SurfaceHelpId, shown: boolean): void {
  const next = { ...(unstored ?? storedObject()), [id]: shown };
  const raw = JSON.stringify(next);
  let stored = false;
  try {
    window.localStorage.setItem(SURFACE_HELP_STORAGE_KEY, raw);
    stored = window.localStorage.getItem(SURFACE_HELP_STORAGE_KEY) === raw;
  } catch {
    stored = false;
  }
  unstored = stored ? null : parseSurfaceHelpChoices(raw);
  for (const listener of listeners) listener();
}

export function useSurfaceHelpShown(id: SurfaceHelpId): boolean {
  const read = (): boolean => surfaceHelpShown(storedChoices(), id);
  return useSyncExternalStore(subscribe, read, read);
}
