import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ComposerErrorStatus, CompactionStatus } from "../../src/renderer/src/components/composer/ComposerStatusItems";
import { CompactOnReturnFailure } from "../../src/renderer/src/components/composer/CompactOnReturnFailure";
import { DuoJudgeNotice } from "../../src/renderer/src/components/DuoJudgeNotice";
import { DelegationSurfaceProvider } from "../../src/renderer/src/components/orchestration/delegation-surface";
import { ProviderMaintenanceNotice, type ProviderMaintenanceNoticeProps } from "../../src/renderer/src/components/ProviderMaintenanceNotice";
import { RequestStatuses } from "../../src/renderer/src/components/status-surface/RequestStatuses";
import { STATUS_ANSWER_WAIT_MS } from "../../src/renderer/src/components/status-surface/StatusSurface";
import { WorkingStatus } from "../../src/renderer/src/components/status-surface/WorkingStatus";
import type { SecretRequestCommandRunner, SecretRequestMessage } from "../../src/renderer/src/utils/response-timeline/secretRequests";
import type { AgentApprovalRequest, AgentInputRequest, ServerEvent } from "../../src/shared/contracts";
import { PARENT_ID, childId, parentDelegation, summary } from "./delegation-fixtures";
import { ChatHarness, statusAnnouncements, statusItem, statusPanel } from "./support/status-surface";

const SECRET = "fake-token-VALUE";

function approval(overrides: Partial<AgentApprovalRequest> = {}): AgentApprovalRequest {
  return {
    id: "approval-1",
    providerId: "codex",
    conversationId: PARENT_ID,
    runId: "run-1",
    turnId: "turn-1",
    kind: "command",
    title: "Approve command",
    detail: "",
    command: "npm test",
    cwd: null,
    reason: null,
    networkScope: null,
    permissionRoots: [],
    availableDecisions: ["approve", "deny", "cancel"],
    ...overrides,
  };
}

const secret: SecretRequestMessage = {
  id: "message-secret",
  conversationId: PARENT_ID,
  turnId: "turn-1",
  role: "system",
  content: "Asked for a secret",
  attachments: [],
  createdAt: "2026-10-29T11:59:00.000Z",
  secretRequest: {
    requestId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
    title: "Registry token",
    description: "Needed to publish.",
    ttlHours: 24,
    status: "pending",
    answeredAt: null,
    expiresAt: null,
    storage: null,
  },
};

const question: AgentInputRequest = {
  id: "question-1",
  providerId: "codex",
  conversationId: PARENT_ID,
  runId: "run-1",
  turnId: "turn-1",
  autoResolutionMs: null,
  questions: [{
    id: "port",
    header: "Port",
    question: "Which port?",
    isOther: true,
    isSecret: false,
    allowMultiple: false,
    options: [{ id: "a", label: "3000", description: "" }, { id: "b", label: "8080", description: "" }],
  }],
};

interface Waiting {
  approvals?: AgentApprovalRequest[];
  questions?: AgentInputRequest[];
  secret?: SecretRequestMessage | null;
  children?: React.ReactNode;
}

const onApproval = vi.fn(async (_request: AgentApprovalRequest, _decision: string) => undefined);
const onAnswer = vi.fn(async (_request: AgentInputRequest, _answers: Record<string, string[]>) => undefined);
const onCommand = vi.fn<SecretRequestCommandRunner>(async () => ({ type: "request.ok", requestId: "ok" }) as ServerEvent);
const saveAgentSecret = vi.fn(async () => ({ status: "saved", expiresAt: "2026-10-30T12:00:00.000Z", storage: "keychain" }));

function chat({ approvals = [], questions = [], secret: message = null, children }: Waiting): React.JSX.Element {
  return (
    <DelegationSurfaceProvider conversationId={PARENT_ID} delegation={parentDelegation([summary(1)])} conversations={undefined}
      run={undefined} openConversation={undefined}>
      <ChatHarness>
        {children}
        <RequestStatuses
          conversationId={PARENT_ID}
          approvals={approvals}
          questions={questions}
          surfaceQuestionIds={new Set(questions.map(({ id }) => id))}
          secret={message}
          onRespondToApproval={onApproval}
          onRespondToInput={onAnswer}
          onReveal={() => undefined}
          onSecretRequestCommand={onCommand}
        />
      </ChatHarness>
    </DelegationSurfaceProvider>
  );
}

const button = (name: string): HTMLElement => within(statusPanel()).getByRole("button", { name });
const count = (): string | null => document.querySelector(".status-stepper-count .visually-hidden")?.textContent ?? null;

function pass(ms = STATUS_ANSWER_WAIT_MS): void {
  act(() => { vi.advanceTimersByTime(ms); });
}

function step(): void {
  fireEvent.click(within(statusItem()).getByRole("button", { name: "Next pending item" }));
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => { fireEvent.click(element); });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  Object.defineProperty(window, "inertia", { configurable: true, writable: true, value: { saveAgentSecret } });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  Object.defineProperty(window, "inertia", { configurable: true, writable: true, value: undefined });
});

describe("a request beside an error", () => {
  const failure = <ComposerErrorStatus id="composer-paste" title="Could not paste" message="The text is too long." onDismiss={() => undefined} />;

  it.each([
    ["the chat's own approval", approval(), "Approval needed"],
    ["a subagent's approval", approval({ id: "child-approval", conversationId: childId(1) }), "Subagent approval needed"],
  ])("shows %s over an error that was already there and brings the error back after the answer", (_case, request, name) => {
    const view = render(chat({ children: failure }));
    expect(statusItem()).toHaveAccessibleName("Could not paste");

    view.rerender(chat({ children: failure, approvals: [request] }));
    expect(statusItem()).toHaveAccessibleName(name);
    expect(button("Approve once")).toBeVisible();
    expect(count()).toBe("Item 1 of 2");
    step();
    expect(statusItem()).toHaveAccessibleName("Could not paste");
    expect(count()).toBe("Item 2 of 2");
    step();
    expect(statusItem()).toHaveAccessibleName(name);

    view.rerender(chat({ children: failure }));
    expect(statusItem()).toHaveAccessibleName("Could not paste");
    expect(count()).toBeNull();
  });

  it("shows an error the composer hits while a request waits, one step away from the request", () => {
    const view = render(chat({ questions: [question] }));
    view.rerender(chat({ questions: [question], children: failure }));
    expect(statusItem()).toHaveAccessibleName("Could not paste");
    expect(count()).toBe("Item 2 of 2");
    expect(statusAnnouncements("assertive")).toEqual(["Could not paste. The text is too long."]);
    step();
    expect(statusItem()).toHaveAccessibleName("Question waiting");
    const again = <ComposerErrorStatus id="composer-paste" title="Could not paste" message="The file is too large." onDismiss={() => undefined} />;
    (document.activeElement as HTMLElement).blur();
    view.rerender(chat({ questions: [question], children: again }));
    expect(statusItem()).toHaveTextContent("The file is too large.");
    view.rerender(chat({ questions: [question] }));
    expect(statusItem()).toHaveAccessibleName("Question waiting");
  });

  it("shows a message held back by a failed compaction over a request that waits", () => {
    const view = render(chat({ questions: [question] }));
    const held = <CompactOnReturnFailure message="The provider refused." disabled={false} onSendWithoutCompacting={() => undefined} onTryAgain={() => undefined} />;
    view.rerender(chat({ questions: [question], children: held }));
    expect(statusItem()).toHaveAccessibleName("Could not compact");
    expect(count()).toBe("Item 2 of 2");
  });

  it("leaves the request in front while the person is answering it", () => {
    const view = render(chat({ questions: [question] }));
    statusItem().querySelector<HTMLElement>(".status-toggle")!.focus();
    view.rerender(chat({ questions: [question], children: failure }));
    expect(statusItem()).toHaveAccessibleName("Question waiting");
    expect(count()).toBe("Item 1 of 2");
    expect(statusAnnouncements("assertive")).toEqual(["Could not paste. The text is too long."]);
  });

  it("puts the request first when a chat opens with both", () => {
    render(chat({ questions: [question], children: failure }));
    expect(statusItem()).toHaveAccessibleName("Question waiting");
  });

  it("moves the focus from an answered request to the safe control of the next one", () => {
    const view = render(chat({ approvals: [approval()], questions: [question] }));
    const answered = statusItem();
    expect(answered).toHaveAccessibleName("Approval needed");
    within(answered).getByRole("button", { name: "Approve once" }).focus();
    view.rerender(chat({ questions: [question] }));
    expect(statusItem()).toHaveAccessibleName("Question waiting");
    expect(document.activeElement).toHaveAttribute("data-status-autofocus");
    expect(statusItem()).toContainElement(document.activeElement as HTMLElement);
  });

  it("takes over from an error that holds the focus and moves the focus to the request's own row, not to a decision", () => {
    const view = render(chat({ children: failure }));
    within(statusItem()).getByRole("button", { name: "Dismiss" }).focus();
    view.rerender(chat({ children: failure, approvals: [approval()] }));
    expect(statusItem()).toHaveAccessibleName("Approval needed");
    expect(statusItem().querySelector(".status-toggle")).toHaveFocus();
  });
});

describe("the wait before a request can be answered", () => {
  it("starts again when a secret takes the place of an approval, so a double click cannot decline it", async () => {
    const view = render(chat({ approvals: [approval()], secret }));
    pass();
    await click(button("Approve once"));
    expect(onApproval).toHaveBeenCalledTimes(1);
    view.rerender(chat({ secret }));

    expect(button("Decline")).toHaveAttribute("aria-disabled", "true");
    await click(button("Decline"));
    const field = screen.getByLabelText<HTMLInputElement>("Registry token");
    expect(field).not.toHaveAttribute("readonly");
    fireEvent.change(field, { target: { value: SECRET } });
    expect(field).toHaveValue(SECRET);
    expect(button("Save securely")).toHaveAttribute("aria-disabled", "true");
    fireEvent.submit(field.form!);
    pass(STATUS_ANSWER_WAIT_MS - 1);
    fireEvent.submit(field.form!);
    await click(button("Decline"));
    expect(onCommand).not.toHaveBeenCalled();
    expect(saveAgentSecret).not.toHaveBeenCalled();

    pass(1);
    expect(button("Decline")).toHaveAttribute("aria-disabled", "false");
    expect(button("Save securely")).toHaveAttribute("aria-disabled", "false");
    await act(async () => { fireEvent.submit(field.form!); });
    expect(saveAgentSecret).toHaveBeenCalledTimes(1);
  });

  it("starts again when an approval takes the place of a secret", async () => {
    const view = render(chat({ secret }));
    pass();
    await click(button("Decline"));
    expect(onCommand).toHaveBeenCalledTimes(1);
    view.rerender(chat({ approvals: [approval()] }));
    await click(button("Decline"));
    await click(button("Approve once"));
    fireEvent.keyDown(button("Approve once"), { key: "Enter", metaKey: true });
    fireEvent.click(button("More decisions"));
    await click(within(statusPanel()).getByRole("menuitem", { name: "Cancel turn" }));
    expect(onApproval).not.toHaveBeenCalled();
    pass();
    await click(button("Decline"));
    expect(onApproval).toHaveBeenCalledExactlyOnceWith(approval(), "deny");
  });

  it("starts again when a question takes the place of an approval, for the options, the digits and Submit alike", async () => {
    const view = render(chat({ approvals: [approval()], questions: [question] }));
    pass();
    await click(button("Approve once"));
    view.rerender(chat({ questions: [question] }));

    const option = within(statusPanel()).getByRole("radio", { name: "3000" });
    expect(option).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(option);
    fireEvent.keyDown(option, { key: "1" });
    expect(option).toHaveAttribute("aria-checked", "false");
    const field = within(statusPanel()).getByRole<HTMLInputElement>("textbox", { name: "Your answer" });
    fireEvent.change(field, { target: { value: "9000" } });
    expect(field).toHaveValue("9000");
    expect(button("Submit")).toHaveAttribute("aria-disabled", "true");
    fireEvent.submit(field.form!);
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
    expect(onAnswer).not.toHaveBeenCalled();

    pass();
    fireEvent.keyDown(option, { key: "1" });
    expect(option).toHaveAttribute("aria-checked", "true");
    await click(button("Submit"));
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(question, { port: ["a"] });
  });

  it("starts again when an approval takes the place of a question", async () => {
    const view = render(chat({ questions: [question] }));
    pass();
    fireEvent.click(within(statusPanel()).getByRole("radio", { name: "3000" }));
    await click(button("Submit"));
    view.rerender(chat({ approvals: [approval()] }));
    expect(button("Approve once")).toHaveAttribute("aria-disabled", "true");
    await click(button("Approve once"));
    expect(onApproval).not.toHaveBeenCalled();
    pass();
    await click(button("Approve once"));
    expect(onApproval).toHaveBeenCalledExactlyOnceWith(approval(), "approve");
  });

  it("starts again between two approvals, and does not when the same one updates or folds in place", async () => {
    const second = approval({ id: "approval-2", command: "npm run build" });
    const view = render(chat({ approvals: [approval(), second] }));
    pass();
    view.rerender(chat({ approvals: [approval({ command: "npm test -- --run", reason: "Checks the fix." }), second] }));
    expect(button("Approve once")).toHaveAttribute("aria-disabled", "false");
    const toggle = statusItem().querySelector<HTMLElement>(".status-toggle")!;
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(button("Approve once")).toHaveAttribute("aria-disabled", "false");

    view.rerender(chat({ approvals: [second] }));
    expect(button("Approve once")).toHaveAttribute("aria-disabled", "true");
    await click(button("Approve once"));
    expect(onApproval).not.toHaveBeenCalled();
  });

  it("marks unavailable answers without the native disabled state, so they keep the focus", () => {
    render(chat({ approvals: [approval()], questions: [question], secret }));
    for (const name of ["Approval needed", "Secret waiting", "Question waiting"]) {
      expect(statusItem()).toHaveAccessibleName(name);
      const held = [...statusPanel().querySelectorAll<HTMLElement>('[aria-disabled="true"]')];
      expect(held.length, name).toBeGreaterThan(1);
      for (const control of held) {
        control.focus();
        expect(control).toHaveFocus();
      }
      expect(statusItem().querySelector(":disabled"), name).toBeNull();
      const last = held.at(-1)!;
      pass();
      expect(last, name).toHaveFocus();
      step();
    }
  });
});

describe("a running turn beside other news", () => {
  const quietSince = (): string => new Date(Date.now() - 20 * 60_000).toISOString();
  const working = (providerActivityAt: string | null = null): React.JSX.Element => (
    <WorkingStatus conversationId={PARENT_ID} turnId="turn-1" runState="running" startedAt={new Date(Date.now() - 1_258_000).toISOString()}
      excludedMs={0} providerActivityAt={providerActivityAt} />
  );
  const maintenance: ProviderMaintenanceNoticeProps = {
    providerLabel: "Codex",
    status: {
      providerId: "codex",
      installedVersion: "8.0.0",
      latestVersion: "9.0.0",
      versionStatus: "update-available",
      updateAvailability: "available",
      installMethod: "npm-global",
      manualCommand: null,
      instructionsUrl: "https://example.test",
      message: null,
      checkedAt: "2026-10-29T12:00:00.000Z",
    } as unknown as ProviderMaintenanceNoticeProps["status"],
    operation: null,
    onRefresh: async () => undefined,
    onUpdate: async () => undefined,
    onCancel: async () => undefined,
    onOpenInstructions: () => undefined,
  };
  const judge = (state: "running" | "failed"): React.JSX.Element => (
    <DuoJudgeNotice
      entry={{ launchId: "launch", role: "side", sideStarted: true, othersFinished: true, comparison: { state, error: null, conversationId: "judge" } } as never}
      conversationStatus="idle"
      pendingAction={null}
      onRetry={() => undefined}
      onCancel={() => undefined}
      onOpenJudge={() => undefined}
      onReadVerdict={() => undefined}
      onDismiss={() => undefined}
    />
  );

  beforeEach(() => window.localStorage.clear());

  it.each([
    ["a provider update", <ProviderMaintenanceNotice key="update" {...maintenance} />, "Codex update available"],
    ["a judge that is comparing", judge("running"), "Judge is comparing both chats"],
    ["a finished compaction", <CompactionStatus key="compacted" notice={{ kind: "success", message: "Freed 40%" }} onDismiss={() => undefined} />, "Compacted"],
  ])("keeps the timer in front of %s and leaves it one step away", (_case, news, name) => {
    const view = render(chat({ children: <>{news}{working()}</> }));
    expect(statusItem()).toHaveAccessibleName("Working");
    expect(statusItem().querySelector(".status-detail")).toHaveTextContent(/20m/u);
    expect(count()).toBe("Item 1 of 2");
    step();
    expect(statusItem()).toHaveAccessibleName(name);
    step();
    expect(statusItem()).toHaveAccessibleName("Working");

    view.rerender(chat({ children: news }));
    expect(statusItem()).toHaveAccessibleName(name);
    expect(count()).toBeNull();
  });

  it("keeps the silence warning in front of an update", () => {
    render(chat({ children: <><ProviderMaintenanceNotice {...maintenance} />{working(quietSince())}</> }));
    expect(statusItem()).toHaveTextContent("No output for");
  });

  it("puts a failed judge in front of working and brings the silence warning back over it", () => {
    const view = render(chat({ children: <>{judge("failed")}{working()}</> }));
    expect(statusItem()).toHaveAccessibleName("Judge didn't finish");
    step();
    expect(statusItem()).toHaveAccessibleName("Working");
    view.rerender(chat({ children: <>{judge("failed")}{working(quietSince())}</> }));
    expect(statusItem()).toHaveTextContent("No output for");
  });

  it("leaves working reachable behind an error, and out of the count behind a request", () => {
    const failure = <ComposerErrorStatus id="composer-paste" title="Could not paste" message="The text is too long." />;
    const view = render(chat({ children: <>{working()}{failure}</> }));
    expect(statusItem()).toHaveAccessibleName("Could not paste");
    step();
    expect(statusItem()).toHaveAccessibleName("Working");
    view.rerender(chat({ children: working(), approvals: [approval()] }));
    expect(statusItem()).toHaveAccessibleName("Approval needed");
    expect(count()).toBeNull();
  });
});
