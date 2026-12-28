import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentApprovalRequest, AgentInputRequest, AgentTurn } from "../../src/shared/contracts";
import type { RequestStatusesProps } from "../../src/renderer/src/components/status-surface/RequestStatuses";
import type { SecretRequestMessage } from "../../src/renderer/src/utils/response-timeline/secretRequests";
import type { LimitResetResult } from "../../src/shared/limit-reset";
import { conversation } from "./composer-fixtures";

const loader = vi.hoisted(() => ({
  requests: (): Promise<unknown> => Promise.reject(new Error("not set")),
  limit: (): Promise<unknown> => Promise.reject(new Error("not set")),
}));

vi.mock("../../src/renderer/src/components/status-surface/loadRequestStatuses", () => ({
  loadRequestStatuses: () => loader.requests(),
  loadLimitResetStatus: () => loader.limit(),
}));

const CONVERSATION_ID = "11111111-1111-4111-8111-111111111111";

const approval: AgentApprovalRequest = {
  id: "approval-1",
  providerId: "codex",
  conversationId: CONVERSATION_ID,
  runId: "run-1",
  turnId: "turn-1",
  kind: "command",
  title: "Approve command",
  detail: null,
  command: "npm test",
  cwd: null,
  reason: null,
  networkScope: null,
  permissionRoots: [],
  availableDecisions: ["approve", "deny"],
};

const question: AgentInputRequest = {
  id: "question-1",
  providerId: "codex",
  conversationId: CONVERSATION_ID,
  runId: "run-1",
  turnId: "turn-1",
  questions: [{
    id: "scope",
    header: "Scope",
    question: "Which module should change?",
    isOther: false,
    isSecret: false,
    allowMultiple: false,
    options: [{ id: "all", label: "All of it", description: "" }],
  }],
  autoResolutionMs: null,
};

const secret: SecretRequestMessage = {
  id: "message-secret",
  conversationId: CONVERSATION_ID,
  turnId: "turn-1",
  role: "system",
  content: "Asked for a secret: Deploy token",
  attachments: [],
  createdAt: "2026-10-29T11:59:00.000Z",
  secretRequest: {
    requestId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
    title: "Deploy token",
    description: "Paste the deploy token.",
    ttlHours: 24,
    status: "pending",
    answeredAt: null,
    expiresAt: null,
    storage: null,
  },
};

function gate<T>(): { promise: Promise<T>; open: (value: T) => void; fail: (reason: Error) => void } {
  let open!: (value: T) => void;
  let fail!: (reason: Error) => void;
  const promise = new Promise<T>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { promise, open, fail };
}

async function mount(update: Partial<RequestStatusesProps> = {}) {
  vi.resetModules();
  const surface = await import("../../src/renderer/src/components/status-surface/StatusSurface");
  const { PendingRequestStatuses } = await import("../../src/renderer/src/components/status-surface/PendingRequestStatuses");
  const controls = (): Promise<unknown> => import("../../src/renderer/src/components/status-surface/RequestStatuses");
  let reveal: (id: string) => boolean = () => false;
  function Reveal(): null {
    reveal = surface.useStatusReveal();
    return null;
  }
  const props: RequestStatusesProps = {
    conversationId: CONVERSATION_ID,
    approvals: [approval],
    questions: [question],
    surfaceQuestionIds: new Set([question.id]),
    secret,
    onRespondToApproval: vi.fn(async () => undefined),
    onRespondToInput: vi.fn(async () => undefined),
    onReveal: vi.fn(),
    onSecretRequestCommand: vi.fn(),
    ...update,
  };
  render(
    <surface.StatusSurfaceProvider scope={CONVERSATION_ID}>
      <Reveal />
      <PendingRequestStatuses {...props} />
      <surface.StatusSurface />
    </surface.StatusSurfaceProvider>,
  );
  return { controls, props, reveal: (id: string) => reveal(id) };
}

function item(): HTMLElement {
  return document.querySelector<HTMLElement>("[data-status-surface] .status-item")!;
}

function spoken(): Element[] {
  return [...document.querySelectorAll('[data-status-surface] [aria-live="polite"] > p')];
}

beforeEach(() => {
  Object.defineProperty(window, "inertia", { configurable: true, writable: true, value: { saveAgentSecret: vi.fn() } });
});

afterEach(() => {
  cleanup();
  Object.defineProperty(window, "inertia", { configurable: true, writable: true, value: undefined });
});

describe("pending requests while their controls load", () => {
  it("opens every pending request at once, then hands each to its full controls in place without folding it or announcing it again", async () => {
    const loading = gate<unknown>();
    loader.requests = () => loading.promise;
    const { controls } = await mount();

    expect(item()).toHaveAccessibleName("Approval needed");
    expect(item()).toHaveAttribute("data-agent-request-id", "approval-1");
    expect(item()).toHaveAttribute("data-status-form", "panel");
    expect(item()).toHaveAttribute("aria-busy", "true");
    expect(item().querySelector(".status-detail")).toBeNull();
    expect(item().querySelector(".status-panel-text")).toHaveTextContent("npm test");
    expect(within(item()).getByText("Item 1 of 3")).toBeInTheDocument();
    expect(within(item()).queryByRole("button", { name: /Approve once|Decline/u })).toBeNull();
    const lines = spoken();
    expect(lines.map((line) => line.textContent)).toEqual([
      "Approval needed: npm test",
      "Codex needs your input: Which module should change?",
      "Asking for a secret: Deploy token",
    ]);

    await act(async () => { loading.open(await controls()); });
    expect(await within(item()).findByRole("button", { name: "Approve once" })).toBeInTheDocument();
    expect(item()).toHaveAttribute("data-status-form", "panel");
    expect(item()).toHaveAttribute("data-agent-request-id", "approval-1");
    expect(item()).not.toHaveAttribute("aria-busy");
    expect(within(item()).getByText("Item 1 of 3")).toBeInTheDocument();
    expect(spoken()).toEqual(lines);

    fireEvent.click(within(item()).getByRole("button", { name: "Next pending item" }));
    expect(item()).toHaveAttribute("data-secret-request-status", secret.secretRequest.requestId);
    fireEvent.click(within(item()).getByRole("button", { name: "Next pending item" }));
    expect(item()).toHaveAttribute("data-agent-request-id", "question-1");
  });

  it("keeps a request folded when it was folded before its controls arrived", async () => {
    const loading = gate<unknown>();
    loader.requests = () => loading.promise;
    const { controls } = await mount({ questions: [], secret: null });
    fireEvent.click(item().querySelector(".status-toggle")!);
    expect(item()).toHaveAttribute("data-status-form", "pill");

    await act(async () => { loading.open(await controls()); });
    await waitFor(() => expect(item()).not.toHaveAttribute("aria-busy"));
    expect(item()).toHaveAttribute("data-status-form", "pill");
    fireEvent.click(item().querySelector(".status-toggle")!);
    expect(within(item()).getByRole("button", { name: "Approve once" })).toBeInTheDocument();
  });

  it("lists questions in the order they arrived, whichever of them is answered on the surface", async () => {
    loader.requests = () => new Promise(() => undefined);
    const earlier = { ...question, id: "question-earlier" };
    await mount({ approvals: [], secret: null, questions: [earlier, question] });
    expect(item()).toHaveAccessibleName("Question waiting");
    fireEvent.click(within(item()).getByRole("button", { name: "Next pending item" }));
    expect(item()).toHaveAttribute("data-agent-request-id", question.id);
  });

  it("lets the transcript's row open the request while the controls are still loading", async () => {
    loader.requests = () => new Promise(() => undefined);
    const { reveal } = await mount();
    let revealed = false;
    act(() => { revealed = reveal("question:question-1"); });
    expect(revealed).toBe(true);
    expect(item()).toHaveAttribute("data-agent-request-id", "question-1");
    expect(item()).toHaveAttribute("data-status-form", "panel");
    expect(item().querySelector(".status-panel-text")).toHaveTextContent("Which module should change?");
  });

  it("says the controls did not load and offers to try again, instead of taking the chat down", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    loader.requests = () => Promise.reject(new Error("Failed to fetch dynamically imported module"));
    const { controls } = await mount({ questions: [], secret: null });

    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(item()).toHaveAccessibleName("Approval needed");
    expect(item()).not.toHaveAttribute("aria-busy");
    expect(item()).toHaveAttribute("data-status-form", "pill");
    expect(item().querySelector(".status-detail")).toHaveTextContent("The controls did not load.");
    await waitFor(() => expect(spoken().map((line) => line.textContent)).toEqual(["Approval needed. The controls did not load."]));
    expect(retry).toHaveAttribute("data-emphasis", "primary");

    loader.requests = controls;
    fireEvent.click(retry);
    expect(await screen.findByRole("button", { name: "Approve once" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await waitFor(() => expect(spoken().map((line) => line.textContent)).toEqual(["Approval needed: npm test"]));
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe("usage limit controls while they load", () => {
  async function mountRoute(onLimitResetCommand: () => Promise<LimitResetResult>) {
    vi.resetModules();
    const surface = await import("../../src/renderer/src/components/status-surface/StatusSurface");
    const { ComposerRouteStatus } = await import("../../src/renderer/src/components/composer/ComposerRouteStatus");
    const current = conversation("limited-chat");
    render(
      <surface.StatusSurfaceProvider scope={current.id}>
        <ComposerRouteStatus
          conversation={current}
          latestTurn={{ id: "turn-1", status: "failed" } as AgentTurn}
          latestTurnSummary={null}
          selectedBackendProfile={undefined}
          conversationProvider={undefined}
          providerHandoffPending={false}
          disabled={false}
          running={false}
          onOpenBackendSetup={() => undefined}
          onLimitResetCommand={onLimitResetCommand}
          onContinueElsewhere={() => undefined}
        />
        <surface.StatusSurface />
      </surface.StatusSurfaceProvider>,
    );
    return current;
  }

  it("says the limit could not be checked and offers to try again when the controls do not load", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    loader.limit = () => Promise.reject(new Error("Failed to fetch dynamically imported module"));
    const onLimitResetCommand = vi.fn(async (): Promise<LimitResetResult> => ({
      kind: "conversation.limit-reset",
      conversationId: "limited-chat",
      offer: null,
      plan: null,
      usageLimited: true,
    }));
    await mountRoute(onLimitResetCommand);

    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(item()).toHaveAccessibleName("Could not check the usage limit");
    expect(item()).toHaveAttribute("data-status-kind", "limit");
    expect(item()).toHaveAttribute("data-limit-reset-state", "unloaded");
    expect(onLimitResetCommand).not.toHaveBeenCalled();

    loader.limit = () => import("../../src/renderer/src/components/status-surface/LimitResetStatus");
    fireEvent.click(retry);
    await waitFor(() => expect(item()).toHaveAttribute("data-limit-reset-state", "limited"));
    expect(item()).toHaveAccessibleName("Usage limit reached");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("shows nothing while the controls are on their way", async () => {
    loader.limit = () => new Promise(() => undefined);
    await mountRoute(vi.fn());
    expect(item()).toBeNull();
  });
});
