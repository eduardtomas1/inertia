import { useSyncExternalStore } from "react";
import { layoutStorage } from "../../utils/layoutStorage";
import type { DelegatedAgentOpenIntent, DelegatedAgentOpenTarget } from "./delegated-agents-contract";

export const DELEGATED_AGENT_OPEN_TARGET_KEY = "inertia:chats:open-agents-in:v1";
export const DEFAULT_DELEGATED_AGENT_OPEN_TARGET: DelegatedAgentOpenTarget = "panel";

const listeners = new Set<() => void>();
let unstored: DelegatedAgentOpenTarget | null = null;

function parseTarget(value: string | null): DelegatedAgentOpenTarget {
  return value === "main" || value === "panel" ? value : DEFAULT_DELEGATED_AGENT_OPEN_TARGET;
}

export function delegatedAgentOpenTarget(): DelegatedAgentOpenTarget {
  return unstored ?? parseTarget(layoutStorage.getItem(DELEGATED_AGENT_OPEN_TARGET_KEY));
}

export function setDelegatedAgentOpenTarget(target: DelegatedAgentOpenTarget): void {
  if (target === DEFAULT_DELEGATED_AGENT_OPEN_TARGET) layoutStorage.removeItem(DELEGATED_AGENT_OPEN_TARGET_KEY);
  else layoutStorage.setItem(DELEGATED_AGENT_OPEN_TARGET_KEY, target);
  unstored = parseTarget(layoutStorage.getItem(DELEGATED_AGENT_OPEN_TARGET_KEY)) === target ? null : target;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  const onStorage = (event: StorageEvent): void => {
    if (event.key !== null && event.key !== DELEGATED_AGENT_OPEN_TARGET_KEY) return;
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

export function useDelegatedAgentOpenTarget(): DelegatedAgentOpenTarget {
  return useSyncExternalStore(subscribe, delegatedAgentOpenTarget, () => DEFAULT_DELEGATED_AGENT_OPEN_TARGET);
}

function primaryModifier(event: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return typeof navigator !== "undefined" && navigator.platform.includes("Mac") ? event.metaKey : event.ctrlKey;
}

export function isDelegatedAgentAlternateKey(event: { key: string; metaKey: boolean; ctrlKey: boolean }): boolean {
  return event.key === "Enter" && primaryModifier(event);
}

export function delegatedAgentClickIntent(event: { button: number; metaKey: boolean; ctrlKey: boolean }): DelegatedAgentOpenIntent {
  return event.button === 1 || primaryModifier(event) ? "alternate" : "primary";
}

export function availableDelegatedAgentTarget(intent: DelegatedAgentOpenIntent, preference: DelegatedAgentOpenTarget,
  panelUnavailable: boolean): DelegatedAgentOpenTarget {
  const target = resolveDelegatedAgentOpenTarget(intent, preference);
  return target === "panel" && panelUnavailable ? "main" : target;
}

export function resolveDelegatedAgentOpenTarget(intent: DelegatedAgentOpenIntent, preference: DelegatedAgentOpenTarget): DelegatedAgentOpenTarget {
  if (intent === "panel" || intent === "main") return intent;
  if (intent === "primary") return preference;
  return preference === "panel" ? "main" : "panel";
}
