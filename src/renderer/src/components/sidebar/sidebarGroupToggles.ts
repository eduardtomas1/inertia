import { useSyncExternalStore } from "react";

export const GROUP_TOGGLES_STORAGE_KEY = "inertia:sidebar:group-toggles:v1";
const MAX_GROUP_TOGGLES = 200;
const NO_TOGGLES: ReadonlySet<string> = new Set();

const listeners = new Set<() => void>();

export function toggledGroupKeys(current: readonly string[], key: string): string[] {
  const without = current.filter((candidate) => candidate !== key);
  return without.length < current.length ? without : [...without, key].slice(-MAX_GROUP_TOGGLES);
}

export function groupExpanded(toggles: ReadonlySet<string>, key: string, startsCollapsed: boolean): boolean {
  return toggles.has(key) === startsCollapsed;
}

function readGroupToggles(): ReadonlySet<string> {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(GROUP_TOGGLES_STORAGE_KEY) ?? "[]");
    return Array.isArray(stored)
      ? new Set(stored.filter((key): key is string => typeof key === "string").slice(-MAX_GROUP_TOGGLES))
      : NO_TOGGLES;
  } catch {
    return NO_TOGGLES;
  }
}

let groupToggles = readGroupToggles();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent): void => {
    if (event.key !== GROUP_TOGGLES_STORAGE_KEY) return;
    groupToggles = readGroupToggles();
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useSidebarGroupToggles(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => groupToggles, () => NO_TOGGLES);
}

function persistGroupToggles(keys: readonly string[]): boolean {
  try {
    window.localStorage.setItem(GROUP_TOGGLES_STORAGE_KEY, JSON.stringify(keys));
    return true;
  } catch {
    return false;
  }
}

export function toggleSidebarGroup(key: string): void {
  const next = toggledGroupKeys([...groupToggles], key);
  groupToggles = new Set(next);
  persistGroupToggles(next);
  for (const listener of listeners) listener();
}
