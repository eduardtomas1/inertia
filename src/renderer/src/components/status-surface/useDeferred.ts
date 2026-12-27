import { useEffect, useState } from "react";

export type Deferred<T> =
  | { state: "loading" }
  | { state: "ready"; value: T }
  | { state: "failed"; retry: () => void };

const loaded = new WeakMap<() => Promise<unknown>, unknown>();

export function useDeferred<T extends object>(load: () => Promise<T>, enabled = true): Deferred<T> {
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<{ load: () => Promise<T>; attempt: number; failed: boolean } | null>(null);
  const ready = loaded.get(load) as T | undefined;
  useEffect(() => {
    if (!enabled || loaded.has(load)) return;
    let current = true;
    load().then((value) => {
      loaded.set(load, value);
      if (current) setSettled({ load, attempt, failed: false });
    }, () => {
      if (current) setSettled({ load, attempt, failed: true });
    });
    return () => { current = false; };
  }, [attempt, enabled, load]);
  if (ready) return { state: "ready", value: ready };
  return settled?.load === load && settled.attempt === attempt && settled.failed
    ? { state: "failed", retry: () => setAttempt((count) => count + 1) }
    : { state: "loading" };
}
