import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { readSourceText } from "../helpers/source-text";
import { ResponseTimeline } from "../../src/renderer/src/components/ResponseTimeline";
import {
  failureDiagnosticsPresentation,
  MAX_COPIED_FAILURE_DIAGNOSTICS_CHARS,
} from "../../src/renderer/src/utils/failureDiagnostics";
import { TURN_POST_PROCESSING_FAILED } from "../../src/shared/turn-post-processing";
import type {
  AgentActivity,
  AgentTurn,
  ChatMessage,
} from "../../src/shared/contracts";

const conversationId = "90909090-9090-4090-8090-909090909090";
const turnId = "turn-failure-diagnostics";
const runId = "run-failure-diagnostics";
const requestedAt = "2030-02-01T10:00:00.000Z";
const completedAt = "2030-02-01T10:00:12.000Z";

function failedTurn(): AgentTurn {
  return {
    id: turnId,
    conversationId,
    runId,
    userMessageId: "user-failure-diagnostics",
    terminalAssistantMessageId: null,
    providerId: "codex",
    modelSelection: {
      harnessId: "codex-app-server",
      backendProfileId: "native:codex:app-server",
      backendProfileDisplayName: "Codex App Server",
      modelId: "gpt-5.6-sol",
      alias: "GPT-5.6-Sol",
      reasoningEffort: "xhigh",
      contextWindowOverride: null,
      providerOptions: {},
      capabilities: [],
      backendConfigurationRevision: 7,
    },
    continuationIdentity: {
      harnessId: "codex-app-server",
      backendProfileId: "native:codex:app-server",
      backendConfigurationRevision: 7,
      modelIdentity: "gpt-5.6-sol",
      endpointIdentity: null,
    },
    harnessId: "codex-app-server",
    backendProfileId: "native:codex:app-server",
    model: "gpt-5.6-sol",
    modelAlias: "GPT-5.6-Sol",
    reasoningEffort: "xhigh",
    interactionMode: "build",
    accessMode: "full",
    providerSessionBefore: "provider-session-secret",
    providerSessionAfter: "provider-session-secret",
    requestedAt,
    startedAt: "2030-02-01T10:00:02.000Z",
    completedAt,
    status: "failed",
    terminalReason: "provider-process-exit",
    checkpointId: null,
    usageAtStart: null,
    usageAtCompletion: null,
    configurationRevision: 7,
    association: "authoritative",
    createdAt: requestedAt,
    updatedAt: completedAt,
  };
}

function userMessage(): ChatMessage {
  return {
    id: "user-failure-diagnostics",
    conversationId,
    turnId,
    role: "user",
    content: "PRIVATE USER REQUEST THAT MUST NOT ENTER DIAGNOSTICS",
    attachments: [],
    createdAt: requestedAt,
  };
}

function failureActivity(detail = [
  "Reason: transport-closed",
  "Phase: running",
  "Exit code: 17",
  "Signal: not reported",
  "Terminal event: not received",
  "Activity: command-42",
  "Cleanup: confirmed",
  "Cause: RPC transport closed",
  "Stack:",
  "    at connect (<workspace>/src/rpc.ts:10:4)",
  "",
  "Recent provider context:",
  "<img src=x onerror=alert(1)>",
  "Last safe provider line",
].join("\n")): AgentActivity {
  return {
    id: "error-failure-diagnostics",
    conversationId,
    runId,
    turnId,
    kind: "error",
    title: "The provider connection closed before the turn completed.",
    detail,
    status: "failed",
    createdAt: completedAt,
  };
}

function renderFailure(
  turn: AgentTurn = failedTurn(),
  activity: AgentActivity = failureActivity(),
  onReaderNavigationIntent?: () => void,
  additionalActivities: AgentActivity[] = [],
): void {
  render(
    <ResponseTimeline
      onReaderNavigationIntent={onReaderNavigationIntent}
      turns={[turn]}
      messages={[userMessage(), ...(turn.terminalAssistantMessageId ? [{
        ...userMessage(), id: turn.terminalAssistantMessageId,
        role: "assistant" as const, content: "The work is complete.", createdAt: completedAt,
      }] : [])]}
      activities={[activity, ...additionalActivities]}
      reasonings={[]}
      plans={[]}
      checkpoints={[]}
      projectRoot="/private/workspace"
      projectId="project-failure-diagnostics"
      conversationId={conversationId}
      streamingText=""
      streamingReasoning=""
      approvals={[]}
      inputRequests={[]}
      showTimestamps={false}
      showThinking={false}
      defaultCodeWrap={false}
      autoCollapseWorkLog
      showChangedFileSummaries={false}
      checkpointRestoreDisabled
      onRespondToInput={async () => undefined}
      onRevertCheckpoint={() => undefined}
      onOpenTurnDiff={() => undefined}
      onCompareTurnArtifacts={() => undefined}
      onOpenTurnFile={() => undefined}
      onStop={() => undefined}
    />,
  );
}

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "inertia");
});

async function failureSummary(): Promise<HTMLElement> {
  return waitFor(() => {
    const summary = document.querySelector<HTMLElement>(".turn-settled-summary");
    expect(summary).not.toBeNull();
    return summary!;
  });
}

async function openFailureDetails(): Promise<HTMLElement> {
  const summary = await failureSummary();
  fireEvent.click(summary);
  await waitFor(() => expect(summary).toHaveAttribute("aria-expanded", "true"));
  return summary;
}

describe("turn failure diagnostics", () => {
  it.each(["Details", "Run details"])("claims navigation only when %s is activated", async (name) => {
    const before = vi.fn(() => toggle.getAttribute("aria-expanded"));
    const turn = name === "Run details"
      ? { ...failedTurn(), status: "completed" as const, terminalReason: "provider-completed", terminalAssistantMessageId: "final-answer" }
      : failedTurn();
    renderFailure(turn, undefined, before);
    const toggle = name === "Run details"
      ? await screen.findByRole("button", { name })
      : await failureSummary();
    fireEvent.pointerDown(toggle);
    expect(before).not.toHaveBeenCalled();
    fireEvent.pointerCancel(toggle);
    expect(before).not.toHaveBeenCalled();
    fireEvent.pointerDown(toggle);
    fireEvent.pointerUp(toggle);
    fireEvent.click(toggle);
    expect(before).toHaveBeenCalledOnce();
    expect(before).toHaveReturnedWith("false");
    await waitFor(() => expect(toggle).toHaveAttribute("aria-expanded", "true"));
  });

  it("says the failure once, in the work row, with the details folded behind it", async () => {
    renderFailure();

    const summary = await failureSummary();
    const heading = summary.querySelector<HTMLElement>(".turn-failure-heading")!;
    expect(heading.querySelector("strong")).toHaveTextContent(/^Failed after 10s$/u);
    expect(heading.querySelector(".turn-failure-reason"))
      .toHaveTextContent(/^The provider connection closed before the turn completed\.$/u);
    expect(summary).toHaveTextContent(/Details$/u);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(summary).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Run failed")).toBeNull();
    expect(document.querySelector("[data-turn-failure-diagnostics]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy diagnostics" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Technical details" })).toBeNull();
    expect(document.body.textContent?.match(/The provider connection closed before the turn completed\./gu))
      .toHaveLength(1);
  });

  it("keeps scrubbed details unmounted until the accessible disclosure opens", async () => {
    renderFailure();

    const toggle = await failureSummary();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    const panelId = toggle.getAttribute("aria-controls")!;
    expect(panelId).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Execution" })).toBeNull();
    expect(document.querySelector("img")).toBeNull();
    expect(document.body.textContent).not.toContain("Last safe provider line");

    toggle.focus();
    fireEvent.keyDown(toggle, { key: "Enter" });
    fireEvent.click(toggle);

    await waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("true"));
    expect(await screen.findByRole("heading", { name: "Execution" })).toBeTruthy();
    expect(document.getElementById(panelId)?.querySelector(".turn-failure-detail")).not.toBeNull();
    expect(document.activeElement).toBe(toggle);
    expect(screen.getByRole("heading", { name: "Provider & process" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Error cause" })).toBeTruthy();
    expect(screen.getByText(/at connect \(<workspace>\/src\/rpc\.ts/u)).toBeTruthy();
    expect(screen.getByText("Resumed existing session")).toBeTruthy();
    const context = screen.getByRole("heading", {
      name: "Recent provider context",
    }).nextElementSibling;
    expect(context?.textContent).toContain("Last safe provider line");
    expect(context?.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(document.querySelector("img")).toBeNull();
    expect(document.body.textContent).not.toContain("provider-session-secret");
  });

  it("offers diagnostics in a chat window that hands them to the main window", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { copyText: vi.fn(), openInMainWindow: vi.fn() } as unknown as typeof window.inertia,
    });
    renderFailure();
    await openFailureDetails();
    expect(await screen.findByRole("button", { name: "View diagnostics" })).toBeVisible();
  });

  it("leaves diagnostics out where no window can show them", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { copyText: vi.fn() } as unknown as typeof window.inertia,
    });
    renderFailure();
    await openFailureDetails();
    await screen.findByRole("button", { name: "Copy diagnostics" });
    expect(screen.queryByRole("button", { name: "View diagnostics" })).toBeNull();
  });

  it("copies the bounded diagnostic dossier without request, path, or session content", async () => {
    let completeCopy!: (copied: boolean) => void;
    const copyResult = new Promise<boolean>((resolve) => { completeCopy = resolve; });
    const copyText = vi.fn((_text: string) => copyResult);
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { copyText } as unknown as typeof window.inertia,
    });
    renderFailure();
    await openFailureDetails();

    fireEvent.click(await screen.findByRole("button", { name: "Copy diagnostics" }));
    await waitFor(() => expect(copyText).toHaveBeenCalledOnce());
    const copied = copyText.mock.calls[0]![0];
    expect(copied).toContain("Inertia turn failure diagnostics");
    expect(copied).toContain(`Run ID: ${runId}`);
    expect(copied).toContain("Failure code: transport-closed");
    expect(copied).toContain("Process cleanup: confirmed");
    expect(copied).toContain("Stack:");
    expect(copied).toContain("<workspace>/src/rpc.ts");
    expect(copied).not.toContain("PRIVATE USER REQUEST");
    expect(copied).not.toContain("/private/workspace");
    expect(copied).not.toContain("provider-session-secret");
    expect(screen.queryByRole("button", { name: "Diagnostics copied" })).toBeNull();
    await act(async () => {
      completeCopy(true);
      await copyResult;
    });
    expect(await screen.findByRole("button", { name: "Diagnostics copied" })).toBeTruthy();
    expect(screen.getAllByRole("status").some(({ textContent }) =>
      textContent === "Diagnostics copied.")).toBe(true);
  });

  it("gives every failure panel in a turn its own accessible ids", async () => {
    const second = {
      ...failureActivity("Reason: provider-exit\nPhase: cleanup"),
      id: "error-failure-diagnostics-cleanup",
      title: "The provider process exited during cleanup.",
      createdAt: "2030-02-01T10:00:13.000Z",
    };
    renderFailure(failedTurn(), failureActivity(), undefined, [second]);

    const summary = await openFailureDetails();
    expect(summary).toHaveTextContent("The provider process exited during cleanup.");
    expect(await screen.findAllByRole("button", { name: "Copy diagnostics" })).toHaveLength(2);
    const sections = [...document.querySelectorAll<HTMLElement>("[data-turn-failure-diagnostics]")];
    expect(sections).toHaveLength(2);
    const ids = sections.flatMap((section) => [...section.querySelectorAll("[id]")].map(({ id }) => id));
    expect(new Set(ids).size).toBe(ids.length);
    sections.forEach((section) => {
      const heading = document.getElementById(section.getAttribute("aria-labelledby")!);
      expect(heading && section.contains(heading)).toBe(true);
      expect(section.querySelector(".turn-failure-detail")).not.toBeNull();
    });
    expect(sections[0]!.textContent).toContain("The provider connection closed before the turn completed.");
    expect(sections[1]!.textContent).toContain("The provider process exited during cleanup.");
  });

  it.each([
    ["the provider's reason", failureActivity(), "The provider connection closed before the turn completed."],
    ["the internal one when nothing else failed", null, "Repository post-processing did not finish."],
  ])("names %s after a later internal failure", async (_name, provider, reason) => {
    const internal = {
      ...failureActivity(JSON.stringify({ code: TURN_POST_PROCESSING_FAILED, effect: "artifacts" })),
      id: "error-post-processing",
      title: "Repository post-processing did not finish.",
      createdAt: "2030-02-01T10:00:13.000Z",
    };
    renderFailure(failedTurn(), provider ?? internal, undefined, provider ? [internal] : []);

    const summary = await openFailureDetails();
    expect(summary.querySelector(".turn-failure-reason")?.textContent).toBe(reason);
    expect(await screen.findAllByRole("button", { name: "Copy diagnostics" })).toHaveLength(provider ? 2 : 1);
  });

  it("shows a visible failure when the diagnostics copy is rejected", async () => {
    const copyText = vi.fn(async () => false);
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { copyText } as unknown as typeof window.inertia,
    });
    renderFailure();
    await openFailureDetails();

    const copy = await screen.findByRole("button", { name: "Copy diagnostics" });
    fireEvent.click(copy);

    await waitFor(() => expect(screen.getByRole("alert"))
      .toHaveTextContent("Couldn't copy. Try again or select the text manually."));
    expect(copy).toHaveTextContent("Copy failed");
    expect(screen.getByRole("button", { name: "Copy diagnostics failed" })).toBe(copy);
    expect(screen.queryByRole("button", { name: "Diagnostics copied" })).toBeNull();
  });

  it.each([
    ["Copy diagnostics", failedTurn()],
    ["Copy final answer", {
      ...failedTurn(),
      status: "completed" as const,
      terminalReason: "provider-completed",
      terminalAssistantMessageId: "final-answer",
    }],
  ])("mounts a timeline alert for %s only while its copy failure is shown", async (name, turn) => {
    const copyText = vi.fn(async () => false);
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { copyText } as unknown as typeof window.inertia,
    });
    renderFailure(turn);
    if (name === "Copy diagnostics") await openFailureDetails();

    const copy = await screen.findByRole("button", { name });
    expect(screen.queryAllByRole("alert")).toHaveLength(0);

    fireEvent.click(copy);
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
    expect(screen.getByRole("alert"))
      .toHaveTextContent("Couldn't copy. Try again or select the text manually.");

    copyText.mockResolvedValue(true);
    fireEvent.click(copy);
    await waitFor(() => expect(copy).toHaveAccessibleName(/copied/iu));
    expect(screen.queryAllByRole("alert")).toHaveLength(0);
  });

  it("stacks the failure facts at the transcript width the row estimate uses", () => {
    const css = readSourceText("src/renderer/src/components/response-timeline/failureDiagnostics.css");
    expect(css).toContain(
      "@container response-transcript (max-width: 664px) {\n  .turn-failure-detail-grid {\n    grid-template-columns: minmax(0, 1fr);",
    );
    expect(css).not.toContain("@media (max-width: 700px)");
    expect(readSourceText("src/renderer/src/utils/response-timeline/virtualization.ts"))
      .toContain("const factsGrid = availableWidth <= 664");
    expect(readSourceText("src/renderer/src/styles.css"))
      .toContain(".response-timeline {\n  width: 100%;\n  min-width: 0;\n  margin: 0 auto;\n  container-name: response-transcript;\n  container-type: inline-size;\n}");
  });

  it("defensively bounds legacy detail and copied output", () => {
    const detail = Array.from(
      { length: 200 },
      (_, index) => `legacy-line-${index}:${"x".repeat(3_000)}`,
    ).join("\n");
    const presentation = failureDiagnosticsPresentation(
      failedTurn(),
      failureActivity(detail),
    );

    expect(presentation.context).toContain("legacy-line-0");
    expect(presentation.context).toContain("…");
    expect(presentation.context).not.toContain("legacy-line-199");
    expect(presentation.copyText.length).toBeLessThanOrEqual(
      MAX_COPIED_FAILURE_DIAGNOSTICS_CHARS,
    );
  });
});
