import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  SaveAgentSecretRequest,
  SaveAgentSecretResult,
  SecretRequestReference,
  SecretRequestStatus,
} from "../../src/shared/agent-secrets";
import type { ServerEvent } from "../../src/shared/contracts";
import { SecretRequestCard, SecretRequestList } from "../../src/renderer/src/components/response-timeline/SecretRequestCard";
import { SecretRequestContext } from "../../src/renderer/src/components/response-timeline/secretRequestContext";
import { SecretStatus } from "../../src/renderer/src/components/status-surface/SecretStatus";
import { StatusItem, StatusSurface, StatusSurfaceProvider } from "../../src/renderer/src/components/status-surface/StatusSurface";
import type { SecretRequestCommandRunner, SecretRequestMessage } from "../../src/renderer/src/utils/response-timeline/secretRequests";
import { passAnswerWait, renderAnswerable, statusAnnouncements, statusItem, statusPanel, statusPanelBody, statusPanelFooter, statusSurface } from "./support/status-surface";

const CONVERSATION_ID = "11111111-1111-4111-8111-111111111111";
const SECRET = "fake-token-k7Qx9-SECRET-VALUE";
const NOW = Date.parse("2026-10-29T12:00:00.000Z");
let requestCounter = 0;

function reference(update: Partial<SecretRequestReference> = {}): SecretRequestReference {
  return {
    requestId: `aaaaaaaa-aaaa-4aaa-8aaa-${String(requestCounter).padStart(12, "0")}`,
    title: "Tailscale auth key",
    description: "Create a reusable, ephemeral key at https://login.tailscale.com/admin/settings/keys.\nTag it tag:ci.",
    ttlHours: 24,
    status: "pending",
    answeredAt: null,
    expiresAt: null,
    storage: null,
    ...update,
  };
}

function message(secretRequest: SecretRequestReference): SecretRequestMessage {
  return {
    id: `message-${secretRequest.requestId}`,
    conversationId: CONVERSATION_ID,
    turnId: "turn-1",
    role: "system",
    content: `Asked for a secret: ${secretRequest.title}`,
    attachments: [],
    createdAt: "2026-10-29T11:59:00.000Z",
    secretRequest,
  };
}

function settled(status: SecretRequestStatus, update: Partial<SecretRequestReference> = {}): SecretRequestReference {
  const answered = status === "saved" || status === "expired" || status === "revoked";
  return reference({
    status,
    answeredAt: status === "pending" ? null : "2026-10-29T11:59:30.000Z",
    expiresAt: answered ? "2026-10-30T11:59:30.000Z" : null,
    storage: answered ? "keychain" : null,
    ...update,
  });
}

const resultEvent = { type: "request.ok", requestId: "ok" } as ServerEvent;
let onCommand: ReturnType<typeof vi.fn<SecretRequestCommandRunner>>;
type SaveAgentSecret = (request: SaveAgentSecretRequest) => Promise<SaveAgentSecretResult>;
const SAVED: SaveAgentSecretResult = { status: "saved", expiresAt: "2026-10-30T12:00:00.000Z", storage: "keychain" };
let saveAgentSecret: ReturnType<typeof vi.fn<SaveAgentSecret>>;

function installBridge(bridge: Record<string, unknown> | undefined): void {
  Object.defineProperty(window, "inertia", { configurable: true, writable: true, value: bridge });
}

function workspace(
  children: React.ReactNode,
  { composer = "", runner }: { composer?: string; runner?: SecretRequestCommandRunner | null } = {},
): React.JSX.Element {
  return (
    <div className="chat-workspace">
      <StatusSurfaceProvider scope={CONVERSATION_ID}>
        <SecretRequestContext.Provider value={{ conversationId: CONVERSATION_ID, onCommand: runner === null ? undefined : runner ?? onCommand }}>
          {children}
        </SecretRequestContext.Provider>
        <StatusSurface onReturnFocus={() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.focus()} />
        <section aria-label="Message composer">
          <textarea aria-label="Message" defaultValue={composer} />
        </section>
      </StatusSurfaceProvider>
    </div>
  );
}

function pending(
  secretRequest: SecretRequestReference = reference(),
  options: { composer?: string; runner?: SecretRequestCommandRunner | null; beside?: React.ReactNode } = {},
): React.JSX.Element {
  const runner = options.runner === null ? undefined : options.runner ?? onCommand;
  return workspace(
    <>
      <SecretRequestCard message={message(secretRequest)} />
      <SecretStatus
        key={secretRequest.requestId}
        message={message(secretRequest)}
        onCommand={runner}
        onReveal={(reveal) => { reveal(); }}
      />
      {options.beside}
    </>,
    options,
  );
}

function step(): void {
  fireEvent.click(within(statusItem()).getByRole("button", { name: "Next pending item" }));
}

function input(): HTMLInputElement {
  return screen.getByLabelText("Tailscale auth key", { selector: "input" }) as HTMLInputElement;
}

beforeEach(() => {
  requestCounter += 1;
  onCommand = vi.fn<SecretRequestCommandRunner>(async () => resultEvent);
  saveAgentSecret = vi.fn<SaveAgentSecret>(async () => SAVED);
  installBridge({ saveAgentSecret });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  installBridge(undefined);
});

describe("pending secret request", () => {
  it("opens a panel above the composer with plain-text instructions, a masked field and the TTL footnote", () => {
    renderAnswerable(pending());
    const item = statusItem();
    const panel = statusPanel();
    expect(item).toHaveAttribute("data-status-kind", "secret");
    expect(item).toHaveAttribute("data-status-tone", "input");
    expect(item).toHaveAttribute("data-status-form", "panel");
    expect(item).toHaveAttribute("data-secret-request-status", reference().requestId);
    expect(item).toHaveAccessibleName("Secret waiting");
    expect(item.querySelector(".status-detail")).toBeNull();
    expect(panel.querySelector(".status-panel-note")).toHaveTextContent("Agent access for 24h");
    expect(screen.getByRole("heading", { level: 3, name: "Tailscale auth key" })).toBeVisible();
    expect(panel.querySelector(".status-panel-text")!.textContent).toBe(reference().description);
    expect(panel.querySelector("a")).toBeNull();
    expect(input()).toHaveAttribute("type", "password");
    expect(input()).toHaveAttribute("placeholder", "Paste the secret");
    expect(input()).toHaveAttribute("autocomplete", "off");
    expect(input()).toHaveAttribute("spellcheck", "false");
    expect(input()).toHaveAttribute("data-1p-ignore");
    expect(input()).toHaveAttribute("data-lpignore", "true");
    expect(screen.getByRole("button", { name: "Save securely" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Decline" })).toHaveAttribute("aria-disabled", "false");
    expect(panel).toHaveTextContent("Kept out of chat, in a private file this agent's commands can read for 24 hours");
    const order = [...panel.querySelectorAll("input, button")].map((node) => node.getAttribute("aria-label") ?? node.getAttribute("name") ?? node.textContent);
    expect(order).toEqual(["agent-secret", "Show secret", "Decline", "Save securely"]);
    expect(statusPanelBody().querySelector("input, button")).toBeNull();
    expect(statusPanelFooter().querySelectorAll("input, button")).toHaveLength(4);
    expect(statusAnnouncements()).toEqual(["Asking for a secret: Tailscale auth key"]);
  });

  it("never takes focus when it arrives, whatever the composer holds", () => {
    const empty = renderAnswerable(pending());
    expect(statusItem()).toHaveAttribute("data-status-form", "panel");
    expect(document.body).toHaveFocus();
    empty.unmount();

    requestCounter += 1;
    const typing = render(workspace(null));
    const composer = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
    composer.focus();
    typing.rerender(pending());
    expect(statusItem()).toHaveAttribute("data-status-form", "panel");
    expect(composer).toHaveFocus();
  });

  it("keeps the typed value out of every attribute, announcement and line of markup", () => {
    renderAnswerable(pending());
    fireEvent.change(input(), { target: { value: SECRET } });
    expect(input().value).toBe(SECRET);
    expect(input()).not.toHaveAttribute("value");
    expect(document.documentElement.outerHTML).not.toContain(SECRET);
    expect(statusSurface().textContent).not.toContain(SECRET);
    fireEvent.click(screen.getByRole("button", { name: "Show secret" }));
    expect(input()).toHaveAttribute("type", "text");
    expect(document.documentElement.outerHTML).not.toContain(SECRET);
  });

  it("keeps the typed value, the reveal choice and an error while the person looks at another pending item", async () => {
    saveAgentSecret.mockRejectedValueOnce(new Error("That secret request is no longer pending."));
    renderAnswerable(pending(reference(), { beside: <StatusItem id="limit" kind="limit" icon={<i />} title="Usage limit reached" /> }));
    fireEvent.change(input(), { target: { value: SECRET } });
    fireEvent.click(screen.getByRole("button", { name: "Show secret" }));
    await act(async () => { fireEvent.submit(input().closest("form")!); });
    expect(within(statusPanel()).getByRole("alert")).toHaveTextContent("That secret request is no longer pending.");

    step();
    expect(statusItem()).toHaveAccessibleName("Usage limit reached");
    expect(document.documentElement.outerHTML).not.toContain(SECRET);
    step();
    expect(input().value).toBe(SECRET);
    expect(input()).toHaveAttribute("type", "text");
    await passAnswerWait();
    expect(screen.getByRole("button", { name: "Save securely" })).toHaveAttribute("aria-disabled", "false");
    expect(within(statusPanel()).getByRole("alert")).toHaveTextContent("That secret request is no longer pending.");
    expect(document.documentElement.outerHTML).not.toContain(SECRET);
  });

  it("keeps a save in flight while the person looks at another pending item, and never sends it twice", async () => {
    let resolve!: (result: SaveAgentSecretResult) => void;
    saveAgentSecret.mockImplementation(() => new Promise<SaveAgentSecretResult>((done) => { resolve = done; }));
    renderAnswerable(pending(reference(), { beside: <StatusItem id="limit" kind="limit" icon={<i />} title="Usage limit reached" /> }));
    fireEvent.change(input(), { target: { value: SECRET } });
    fireEvent.submit(input().closest("form")!);
    step();
    step();
    expect(screen.getByRole("button", { name: "Saving…" })).toHaveAttribute("aria-disabled", "true");
    expect(input()).toHaveAttribute("readonly");
    fireEvent.submit(input().closest("form")!);
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(saveAgentSecret).toHaveBeenCalledOnce();
    expect(onCommand).not.toHaveBeenCalled();
    await act(async () => { resolve(SAVED); });
    expect(input().value).toBe("");
    expect(screen.getByRole("button", { name: "Save securely" })).toHaveAttribute("aria-disabled", "true");
  });

  it("opens the panel again to show an error after the person folded it", async () => {
    onCommand.mockRejectedValueOnce(new Error("That secret request is no longer pending."));
    renderAnswerable(pending());
    const decline = screen.getByRole("button", { name: "Decline" });
    fireEvent.click(statusItem().querySelector<HTMLElement>(".status-toggle")!);
    expect(statusItem()).toHaveAttribute("data-status-form", "pill");
    await act(async () => { fireEvent.click(decline); });
    expect(statusItem()).toHaveAttribute("data-status-form", "panel");
    expect(within(statusPanel()).getByRole("alert")).toHaveTextContent("That secret request is no longer pending.");
  });

  it("leaves a quiet row in the transcript that opens the panel and never holds the field", async () => {
    const user = userEvent.setup();
    renderAnswerable(pending());
    const card = screen.getByRole("region", { name: "Asking for a secret: Tailscale auth key" });
    expect(card).toHaveAttribute("data-secret-request-state", "pending");
    expect(card).toHaveClass("is-pointer");
    expect(card.querySelector("input")).toBeNull();
    await user.click(statusItem().querySelector<HTMLElement>(".status-toggle")!);
    expect(statusItem()).toHaveAttribute("data-status-form", "pill");
    await user.click(within(card).getByRole("button", { name: "Answer below" }));
    expect(statusItem()).toHaveAttribute("data-status-form", "panel");
    expect(input()).toHaveFocus();
  });

  it("follows the requested time to live in the footnote", () => {
    const { rerender } = renderAnswerable(pending(reference({ ttlHours: 1 })));
    expect(screen.getByText("Kept out of chat, in a private file this agent's commands can read for 1 hour")).toBeVisible();
    rerender(pending(reference({ ttlHours: 6 })));
    expect(screen.getByText("Kept out of chat, in a private file this agent's commands can read for 6 hours")).toBeVisible();
  });

  it("reveals and hides the value with a pressed toggle and preserves caret selection", () => {
    renderAnswerable(pending());
    fireEvent.change(input(), { target: { value: SECRET } });
    input().focus();
    input().setSelectionRange(5, 10);
    const toggle = screen.getByRole("button", { name: "Show secret" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Hide secret" })).toHaveAttribute("aria-pressed", "true");
    expect(input()).toHaveAttribute("type", "text");
    expect(input().selectionStart).toBe(5);
    expect(input().selectionEnd).toBe(10);
    fireEvent.click(screen.getByRole("button", { name: "Hide secret" }));
    expect(input()).toHaveAttribute("type", "password");
    expect(input().selectionStart).toBe(5);
    expect(input().selectionEnd).toBe(10);
  });

  it("saves through the desktop bridge only, clears the field, and focus returns to the composer once the request is answered", async () => {
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error"), vi.spyOn(console, "info"), vi.spyOn(console, "debug")];
    const view = renderAnswerable(pending());
    fireEvent.change(input(), { target: { value: `  ${SECRET}  ` } });
    input().focus();
    await act(async () => {
      fireEvent.submit(input().closest("form")!);
    });
    const request = reference();
    expect(saveAgentSecret).toHaveBeenCalledOnce();
    expect(saveAgentSecret).toHaveBeenCalledWith({ conversationId: CONVERSATION_ID, requestId: request.requestId, secret: SECRET });
    expect(onCommand).not.toHaveBeenCalled();
    expect(input().value).toBe("");
    expect(JSON.stringify(logs.flatMap((spy) => spy.mock.calls))).not.toContain(SECRET);
    expect(document.documentElement.outerHTML).not.toContain(SECRET);

    view.rerender(workspace(<SecretRequestCard message={message(settled("saved"))} />));
    expect(document.querySelector("[data-status-surface] .status-item")).toBeNull();
    expect(screen.getByLabelText("Message")).toHaveFocus();
  });

  it("submits with the Enter key; Escape only folds the panel and keeps the typed value out of every command", async () => {
    const user = userEvent.setup();
    renderAnswerable(pending());
    await user.click(input());
    await user.keyboard(SECRET);
    await user.keyboard("{Escape}");
    expect(onCommand).not.toHaveBeenCalled();
    expect(saveAgentSecret).not.toHaveBeenCalled();
    expect(statusItem()).toHaveAttribute("data-status-form", "pill");
    expect(statusItem().querySelector(".status-row")!.textContent).not.toContain(SECRET);
    await user.click(statusItem().querySelector<HTMLElement>(".status-toggle")!);
    expect(input()).toHaveFocus();
    expect(input().value).toBe(SECRET);
    await user.keyboard("{Enter}");
    expect(saveAgentSecret).toHaveBeenCalledOnce();
    expect(saveAgentSecret.mock.calls[0]![0]).toMatchObject({ secret: SECRET });
  });

  it("sends a double submit once and shows Saving while busy", async () => {
    let resolve!: (result: SaveAgentSecretResult) => void;
    saveAgentSecret.mockImplementation(() => new Promise<SaveAgentSecretResult>((done) => { resolve = done; }));
    renderAnswerable(pending());
    fireEvent.change(input(), { target: { value: SECRET } });
    const form = input().closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(saveAgentSecret).toHaveBeenCalledOnce();
    expect(form).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Saving…" })).toHaveAttribute("aria-disabled", "true");
    await act(async () => { resolve(SAVED); });
    expect(form).toHaveAttribute("aria-busy", "false");
  });

  it("keeps the value after a failure and shows only fixed copy", async () => {
    saveAgentSecret.mockRejectedValueOnce(new Error("Error invoking remote method 'inertia:save-agent-secret': Error: That secret request is no longer pending."));
    renderAnswerable(pending());
    fireEvent.change(input(), { target: { value: SECRET } });
    await act(async () => { fireEvent.submit(input().closest("form")!); });
    expect(within(statusPanel()).getByRole("alert")).toHaveTextContent("That secret request is no longer pending.");
    expect(input().value).toBe(SECRET);
    expect(input()).toHaveAttribute("aria-invalid", "true");

    saveAgentSecret.mockRejectedValueOnce(new Error(`vault rejected ${SECRET}`));
    await act(async () => { fireEvent.submit(input().closest("form")!); });
    expect(within(statusPanel()).getByRole("alert")).toHaveTextContent("The secret could not be saved. Try again.");
    expect(within(statusPanel()).getByRole("alert").textContent).not.toContain(SECRET);
  });

  it("rejects too-short (under 8 chars) and overly long values before they leave the panel", async () => {
    renderAnswerable(pending());
    fireEvent.change(input(), { target: { value: "1234567" } });
    await act(async () => { fireEvent.submit(input().closest("form")!); });
    expect(saveAgentSecret).not.toHaveBeenCalled();
    expect(within(statusPanel()).getByRole("alert")).toHaveTextContent("The secret must be at least 8 characters long.");

    fireEvent.change(input(), { target: { value: "x".repeat(16_385) } });
    await act(async () => { fireEvent.submit(input().closest("form")!); });
    expect(saveAgentSecret).not.toHaveBeenCalled();
    expect(within(statusPanel()).getByRole("alert")).toHaveTextContent("The secret is longer than 16,384 characters.");
  });

  it("declines through the runtime command, clears the field and resets reveal", async () => {
    let resolveDecline!: (event: ServerEvent) => void;
    onCommand.mockImplementationOnce(() => new Promise<ServerEvent>((resolve) => { resolveDecline = resolve; }));
    renderAnswerable(pending());
    fireEvent.change(input(), { target: { value: SECRET } });
    fireEvent.click(screen.getByRole("button", { name: "Show secret" }));
    expect(input()).toHaveAttribute("type", "text");
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(screen.getByRole("button", { name: "Declining…" })).toHaveAttribute("aria-disabled", "true");
    await act(async () => { resolveDecline(resultEvent); });
    expect(onCommand).toHaveBeenCalledWith("secret-request.decline", {
      type: "secret-request.decline",
      payload: { conversationId: CONVERSATION_ID, requestId: reference().requestId },
    });
    expect(JSON.stringify(onCommand.mock.calls)).not.toContain(SECRET);
    expect(saveAgentSecret).not.toHaveBeenCalled();
    expect(input().value).toBe("");
    expect(input()).toHaveAttribute("type", "password");
  });

  it("shows fixed decline errors and preserves typed value on failure", async () => {
    onCommand.mockRejectedValueOnce(new Error("That secret request is no longer pending."));
    renderAnswerable(pending());
    fireEvent.change(input(), { target: { value: SECRET } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Decline" })); });
    expect(within(statusPanel()).getByRole("alert")).toHaveTextContent("That secret request is no longer pending.");
    expect(input().value).toBe(SECRET);

    onCommand.mockRejectedValueOnce(new Error(`internal failure ${SECRET}`));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Decline" })); });
    expect(within(statusPanel()).getByRole("alert")).toHaveTextContent("Couldn't decline. Try again.");
    expect(within(statusPanel()).getByRole("alert").textContent).not.toContain(SECRET);
  });

  it("answers from a detached chat window whose bridge exposes saveAgentSecret", async () => {
    installBridge({ getWindowContext: vi.fn(), openInMainWindow: vi.fn(), saveAgentSecret });
    renderAnswerable(pending());
    fireEvent.change(input(), { target: { value: SECRET } });
    await act(async () => { fireEvent.submit(input().closest("form")!); });
    expect(saveAgentSecret).toHaveBeenCalledOnce();
  });
});

describe("read-only secret request", () => {
  it("shows a single quiet line in the transcript and a plain pill when the window cannot answer", () => {
    installBridge({ getWindowContext: vi.fn() });
    render(pending());
    const card = screen.getByRole("region", { name: "Asking for a secret: Tailscale auth key" });
    expect(card).toHaveAttribute("data-secret-request-mode", "read-only");
    expect(card).toHaveTextContent("Tailscale auth key·Waiting for your answer in the main window");
    expect(card.querySelector("input, button")).toBeNull();
    expect(statusItem()).toHaveAttribute("data-secret-request-mode", "read-only");
    expect(statusItem()).toHaveAttribute("data-status-form", "pill");
    expect(statusItem().querySelector(".status-row")).toHaveTextContent("Secret waitingWaiting for your answer in the main windowView request");
    expect(statusItem().querySelector("input")).toBeNull();
    expect(statusAnnouncements()).toEqual(["Secret waiting. Waiting for your answer in the main window"]);
  });

  it("offers View request, which brings the transcript's row into view and focuses it", () => {
    installBridge({ getWindowContext: vi.fn() });
    render(pending());
    const card = screen.getByRole("region", { name: "Asking for a secret: Tailscale auth key" });
    const scrollIntoView = vi.fn();
    card.scrollIntoView = scrollIntoView;
    const view = within(statusItem()).getByRole("button", { name: "View request" });
    expect(view).toHaveAttribute("aria-controls", card.id);
    fireEvent.click(view);
    expect(scrollIntoView).toHaveBeenCalledOnce();
    expect(card).toHaveFocus();
  });

  it("is read-only without a command runner", () => {
    render(pending(reference(), { runner: null }));
    expect(document.querySelector('input[name="agent-secret"]')).toBeNull();
    expect(statusItem().querySelector(".status-detail")).toHaveTextContent("Waiting for your answer in the main window");
    expect(screen.getByRole("region", { name: "Asking for a secret: Tailscale auth key" }))
      .toHaveTextContent("Waiting for your answer in the main window");
  });
});

describe("settled secret request rows", () => {
  it.each([
    ["declined", "Declined"],
    ["ended", "Request ended"],
    ["expired", "Expired"],
    ["revoked", "Revoked"],
  ] as const)("renders %s as one row", (status, copy) => {
    render(workspace(<SecretRequestCard message={message(settled(status))} />));
    const card = document.querySelector(`[data-secret-request-state="${status}"]`)!;
    expect(screen.queryByRole("region", { name: "Asking for a secret: Tailscale auth key" })).toBeNull();
    expect(card).toHaveAttribute("data-secret-request-state", status);
    expect(card).toHaveClass("is-settled");
    expect(card.querySelector(".secret-request-row-status")).toHaveTextContent(copy);
    expect(card.querySelector("input")).toBeNull();
    expect(screen.queryByRole("button", { name: /Revoke/u })).toBeNull();
  });

  it("shows the expiry of a saved secret, refreshes it each minute and never the value", () => {
    vi.useFakeTimers({ now: NOW });
    render(workspace(<SecretRequestCard message={message(settled("saved"))} />));
    expect(screen.getByText("Saved · expires in 23h")).toBeVisible();
    act(() => { vi.setSystemTime(Date.parse("2026-10-30T11:20:00.000Z")); vi.advanceTimersByTime(60_000); });
    expect(screen.getByText("Saved · expires in 39m")).toBeVisible();
  });

  it("says when a saved secret only lives until Inertia quits", () => {
    vi.useFakeTimers({ now: NOW });
    render(workspace(<SecretRequestCard message={message(settled("saved", { storage: "memory" }))} />));
    expect(screen.getByText("Saved · expires in 23h · kept until Inertia quits")).toBeVisible();
  });

  it("revokes a saved secret from its row even without the saveAgentSecret bridge", async () => {
    installBridge({ getWindowContext: vi.fn() });
    render(workspace(<SecretRequestCard message={message(settled("saved"))} />));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Revoke Tailscale auth key" })); });
    expect(onCommand).toHaveBeenCalledWith("secret-request.revoke", {
      type: "secret-request.revoke",
      payload: { requestId: reference().requestId },
    });
  });

  it("hides revoke when no command runner is provided", () => {
    render(workspace(<SecretRequestCard message={message(settled("saved"))} />, { runner: null }));
    expect(screen.queryByRole("button", { name: /Revoke/u })).toBeNull();
  });

  it.each([
    ["A program is still using this secret's file, so Inertia couldn't delete it. Close it and try again.",
      "A program is still using this secret's file, so Inertia couldn't delete it. Close it and try again."],
    ["That secret is no longer active.", "That secret is no longer active."],
    ["EBUSY: resource busy or locked, unlink '/home/me/agent-secrets/token/key'", "Couldn't revoke. Try again."],
  ])("shows only a vetted revoke failure and keeps the saved status (%s)", async (thrown, shown) => {
    vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true });
    const runner = vi.fn<SecretRequestCommandRunner>(async () => { throw new Error(thrown); });
    render(workspace(<SecretRequestCard message={message(settled("saved"))} />, { runner }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Revoke Tailscale auth key" })); });
    expect(screen.getByRole("alert")).toHaveTextContent(shown);
    expect(document.body.textContent).not.toContain("EBUSY");
    expect(document.body.textContent).not.toContain("/home/me");
    expect(screen.getByText("Saved · expires in 23h")).toBeVisible();
    expect(screen.getByRole("button", { name: "Revoke Tailscale auth key" })).toBeEnabled();
  });

  it("announces the transition in a polite live region", () => {
    const asked = reference();
    const { rerender } = render(workspace(<SecretRequestCard message={message(asked)} />));
    const live = screen.getByRole("region", { name: "Asking for a secret: Tailscale auth key" }).querySelector('[role="status"]')!;
    expect(live).toHaveTextContent("");
    rerender(workspace(<SecretRequestCard message={message(settled("saved"))} />));
    expect(live.isConnected).toBe(true);
    expect(live).toHaveTextContent("Secret saved");
    rerender(workspace(<SecretRequestCard message={message(settled("revoked"))} />));
    expect(live).toHaveTextContent("Secret revoked");
  });

  it("lists settled rows for a consolidated turn", () => {
    render(workspace(<SecretRequestList messages={[message(settled("declined"))]} />));
    expect(screen.getByRole("list", { name: "Secret requests" })).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });
});
