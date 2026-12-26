import type { ReactNode } from "react";
import { act, render, waitFor, type RenderResult } from "@testing-library/react";
import { vi } from "vitest";

import {
  STATUS_ANSWER_WAIT_MS,
  StatusSurface,
  StatusSurfaceProvider,
} from "../../../src/renderer/src/components/status-surface/StatusSurface";

export function StatusHarness({
  children,
  onReturnFocus,
  scope = "chat",
}: {
  children: ReactNode;
  onReturnFocus?: () => void;
  scope?: string;
}): React.JSX.Element {
  return (
    <StatusSurfaceProvider scope={scope}>
      {children}
      <StatusSurface onReturnFocus={onReturnFocus} />
    </StatusSurfaceProvider>
  );
}

export function ChatHarness({
  children,
  outside,
  scope = "chat",
}: {
  children: ReactNode;
  outside?: ReactNode;
  scope?: string;
}): React.JSX.Element {
  return (
    <main className="chat-workspace">
      <StatusSurfaceProvider scope={scope}>
        {children}
        <StatusSurface onReturnFocus={() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.focus()} />
        <section aria-label="Message composer"><textarea aria-label="Message" /></section>
      </StatusSurfaceProvider>
      {outside}
    </main>
  );
}

export function statusSurface(): HTMLElement {
  const element = document.querySelector<HTMLElement>("[data-status-surface]");
  if (!element) throw new Error("status surface is not mounted");
  return element;
}

export function statusItem(): HTMLElement {
  const element = statusSurface().querySelector<HTMLElement>(".status-item");
  if (!element) throw new Error("status surface shows no item");
  return element;
}

export function queryStatusItem(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-status-surface] .status-item");
}

export function queryStatusError(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-status-surface] .status-item[data-status-kind="error"]');
}

export function statusError(): HTMLElement {
  const element = queryStatusError();
  if (!element) throw new Error("status surface shows no error");
  return element;
}

export function findStatusError(): Promise<HTMLElement> {
  return waitFor(() => statusError());
}

export function statusPanel(): HTMLElement {
  const element = statusItem().querySelector<HTMLElement>(".status-panel");
  if (!element) throw new Error("status item has no panel");
  return element;
}

export function statusAnnouncements(politeness: "polite" | "assertive" = "polite"): string[] {
  return [...statusSurface().querySelectorAll(`[aria-live="${politeness}"] > p`)].map((line) => line.textContent ?? "");
}

export function statusAnnouncement(politeness: "polite" | "assertive" = "polite"): string {
  return statusAnnouncements(politeness).join("\n");
}

export function statusPanelBody(): HTMLElement {
  const element = statusPanel().querySelector<HTMLElement>(":scope > .status-panel-body");
  if (!element) throw new Error("status panel has no body");
  return element;
}

export function statusPanelFooter(): HTMLElement {
  const element = statusPanel().querySelector<HTMLElement>(":scope > .status-panel-footer");
  if (!element) throw new Error("status panel has no footer");
  return element;
}

export function renderAnswerable(ui: React.JSX.Element): RenderResult {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const view = render(ui);
    act(() => { vi.advanceTimersByTime(STATUS_ANSWER_WAIT_MS); });
    return view;
  } finally {
    vi.useRealTimers();
  }
}

export async function passAnswerWait(): Promise<void> {
  await act(() => new Promise<void>((resolve) => { setTimeout(resolve, STATUS_ANSWER_WAIT_MS); }));
}
