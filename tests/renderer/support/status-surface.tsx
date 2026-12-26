import type { ReactNode } from "react";
import { waitFor } from "@testing-library/react";

import {
  StatusSurface,
  StatusSurfaceProvider,
} from "../../../src/renderer/src/components/status-surface/StatusSurface";

export function StatusHarness({
  children,
  onReturnFocus,
}: {
  children: ReactNode;
  onReturnFocus?: () => void;
}): React.JSX.Element {
  return (
    <StatusSurfaceProvider>
      {children}
      <StatusSurface onReturnFocus={onReturnFocus} />
    </StatusSurfaceProvider>
  );
}

export function ChatHarness({
  children,
  outside,
}: {
  children: ReactNode;
  outside?: ReactNode;
}): React.JSX.Element {
  return (
    <main className="chat-workspace">
      <StatusSurfaceProvider>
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

export function statusAnnouncement(politeness: "polite" | "assertive" = "polite"): string {
  return statusSurface().querySelector(`[aria-live="${politeness}"]`)?.textContent ?? "";
}
