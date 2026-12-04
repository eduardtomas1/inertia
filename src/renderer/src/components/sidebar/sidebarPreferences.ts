import { useSyncExternalStore } from "react";

export const WORKING_SHELF_STORAGE_KEY = "inertia:sidebar:working-shelf:v1";

const listeners = new Set<() => void>();

function readWorkingShelfEnabled(): boolean {
  try {
    return window.localStorage.getItem(WORKING_SHELF_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

let workingShelfEnabled = readWorkingShelfEnabled();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent): void => {
    if (event.key !== WORKING_SHELF_STORAGE_KEY) return;
    workingShelfEnabled = readWorkingShelfEnabled();
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useWorkingShelfEnabled(): boolean {
  return useSyncExternalStore(subscribe, () => workingShelfEnabled, () => true);
}

function persistWorkingShelfEnabled(enabled: boolean): boolean {
  try {
    window.localStorage.setItem(WORKING_SHELF_STORAGE_KEY, enabled ? "on" : "off");
    return true;
  } catch {
    return false;
  }
}

export function setWorkingShelfEnabled(enabled: boolean): void {
  workingShelfEnabled = enabled;
  persistWorkingShelfEnabled(enabled);
  for (const listener of listeners) listener();
}
