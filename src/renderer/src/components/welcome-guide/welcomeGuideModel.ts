import type { ProviderInfo } from "@shared/contracts";

import type { WelcomeShortcut } from "../../utils/welcomeGuide";
import { GUIDE_TOPICS, type GuideTopicId } from "./guideTopics";

export const WELCOME_STEPS = [
  { id: "welcome", title: "Welcome", primary: "Take the tour" },
  { id: "tour", title: "How it works", primary: "Connect an agent" },
  { id: "agents", title: "Connect an agent", primary: "Continue" },
  { id: "start", title: "Start", primary: "Start using Inertia" },
] as const;

export type WelcomeTopicId = Extract<GuideTopicId, "split" | "work" | "duo" | "ship" | "limits" | "keys">;

/** The first-run tour's topics, in tour order, drawn from the shared guide catalog. */
const WELCOME_TOPIC_IDS: readonly WelcomeTopicId[] = ["split", "work", "duo", "ship", "limits", "keys"];

export const WELCOME_TOPICS: ReadonlyArray<{
  id: WelcomeTopicId;
  title: string;
  detail: string;
}> = WELCOME_TOPIC_IDS.map((id) => ({ id, ...GUIDE_TOPICS[id] }));

export const WELCOME_TILES: ReadonlyArray<{
  demo: WelcomeTopicId;
  title: string;
}> = [
  { demo: "work", title: "Follow every agent" },
  { demo: "split", title: "Work side by side" },
  { demo: "ship", title: "Review, then ship" },
];

export function topicDetail(
  detail: string,
  shortcuts: readonly WelcomeShortcut[],
): string {
  const keys = (label: string, fallback: string): string =>
    shortcuts.find((shortcut) => shortcut.label === label)?.keys ?? fallback;
  return detail
    .replace("{search}", keys("Search", "⌘K"))
    .replace("{newChat}", keys("New chat", "⌘N"));
}

export type ProviderReadiness = "ready" | "sign-in" | "install" | "checking" | "attention";

export const PROVIDER_READINESS_LABELS: Record<ProviderReadiness, string> = {
  ready: "Ready",
  "sign-in": "Sign in needed",
  install: "Not installed",
  checking: "Checking…",
  attention: "Needs attention",
};

export function providerReadiness(
  provider: Pick<ProviderInfo, "canRun" | "installState" | "authState">,
): ProviderReadiness {
  if (provider.canRun) return "ready";
  if (provider.installState === "checking" || provider.authState === "checking") {
    return "checking";
  }
  if (provider.installState === "not-installed") return "install";
  if (provider.authState === "unauthenticated") return "sign-in";
  return "attention";
}

export function clampWelcomeStep(step: number): number {
  return Math.min(WELCOME_STEPS.length - 1, Math.max(0, step));
}
