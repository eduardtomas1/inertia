import { mixedPreMergeChecks } from "../helpers/pre-merge-checks";
import { readSourceText } from "../helpers/source-text";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PreMergeConfidenceDialog } from "../../src/renderer/src/components/PreMergeConfidenceDialog";
import type { GitPreMergeConfidence, ServerEvent } from "../../src/shared/contracts";

function confidence(
  overrides: Partial<GitPreMergeConfidence> = {},
): GitPreMergeConfidence {
  const head = "a".repeat(40);
  return {
    generatedAt: new Date().toISOString(),
    state: "ready",
    unavailableReason: null,
    local: {
      branch: "codex/confidence",
      head,
      dirty: false,
      files: [],
      filesTruncated: false,
    },
    github: {
      repository: "openai/codex",
      number: 42,
      url: "https://github.com/openai/codex/pull/42",
      title: "Build pre-merge confidence",
      state: "OPEN",
      draft: false,
      headBranch: "codex/confidence",
      head,
      baseBranch: "main",
      mergeState: "CLEAN",
      reviewDecision: "APPROVED",
      updatedAt: new Date().toISOString(),
    },
    identity: {
      state: "exact",
      detail: "Local aaaaaaaa exactly matches GitHub PR #42.",
    },
    requiredChecks: {
      state: "passed", detail: "The required check passed.",
      checks: [{
        name: "merge-ready", state: "passed", sourceAppId: 77,
        detailsUrl: "https://github.com/openai/codex/actions/runs/99/job/43",
      }],
    },
    checks: [
      { name: "Linux x64", workflow: "CI", state: "passed", detailsUrl: null, startedAt: null, completedAt: null },
      { name: "Windows x64", workflow: "CI", state: "passed", detailsUrl: null, startedAt: null, completedAt: null },
      { name: "macOS arm64", workflow: "CI", state: "passed", detailsUrl: null, startedAt: null, completedAt: null },
    ],
    checksTruncated: false,
    platforms: [
      { platform: "Linux", state: "passed", checks: [{ name: "Linux x64", state: "passed" }] },
      { platform: "Windows", state: "passed", checks: [{ name: "Windows x64", state: "passed" }] },
      { platform: "macOS", state: "passed", checks: [{ name: "macOS arm64", state: "passed" }] },
    ],
    reviewThreads: [],
    reviewThreadsTruncated: false,
    files: [
      { path: "src/server/git/github-pre-merge.ts", area: "Local runtime", insertions: 80, deletions: 2 },
      { path: "tests/server/github-pre-merge.test.ts", area: "Tests", insertions: 45, deletions: 0 },
    ],
    totalFiles: 2,
    filesTruncated: false,
    areas: [
      { name: "Local runtime", files: 1 },
      { name: "Tests", files: 1 },
    ],
    changedTestFiles: ["tests/server/github-pre-merge.test.ts"],
    focusedTestChecks: ["Renderer DOM tests"],
    bundle: {
      state: "not-published",
      summary: "No authoritative bundle delta was published for this exact head.",
    },
    authorClaim: {
      source: "pull-request-body",
      body: "## Verification\n\n- npm run check",
      truncated: false,
    },
    mergeReadiness: { state: "ready", blockers: [] },
    releaseReadiness: {
      state: "not-proven",
      detail: "Release evidence requires the exact tag workflow.",
    },
    ...overrides,
  };
}

function result(value: GitPreMergeConfidence): ServerEvent {
  return {
    type: "request.result",
    requestId: crypto.randomUUID(),
    result: { kind: "git.pr.confidence", confidence: value },
  };
}

function summaryRow(label: string): HTMLElement {
  const section = screen.getByRole("region", { name: "Confidence summary" });
  return within(section).getByText(label).nextElementSibling as HTMLElement;
}

function renderDialog(run: () => Promise<ServerEvent>) {
  return render(<PreMergeConfidenceDialog open projectId="p" repositoryPath="." authorityRef="ref"
    run={run} onClose={vi.fn()} />);
}

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(window, "inertia");
});

describe("PreMergeConfidenceDialog", () => {
  it("shows exact-head GitHub evidence without promoting claims or missing bundle proof", async () => {
    const value = confidence();
    const run = vi.fn(async () => result(value));
    const onClose = vi.fn();
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { openExternal: vi.fn(async () => undefined) },
    });
    render(<PreMergeConfidenceDialog
      open
      projectId="11111111-1111-4111-8111-111111111111"
      conversationId="22222222-2222-4222-8222-222222222222"
      repositoryPath="."
      authorityRef="33333333-3333-4333-8333-333333333333"
      run={run}
      onClose={onClose}
    />);

    const dialog = await screen.findByRole("dialog", {
      name: "Pull request #42",
    });
    expect(summaryRow("Required by GitHub")).toHaveTextContent("Passed");
    expect(summaryRow("Inertia’s strict standard")).toHaveTextContent("Met");
    expect(within(dialog).getAllByText("GitHub").length).toBeGreaterThan(2);
    expect(within(dialog).getByText("No unresolved, current review threads."))
      .toBeInTheDocument();
    expect(within(dialog).getByText(/No authoritative bundle delta/iu))
      .toBeInTheDocument();
    expect(within(dialog).getByText("Not proven"))
      .toBeInTheDocument();
    expect(within(dialog).getByText("Author claim"))
      .toBeInTheDocument();
    expect(within(dialog).getByText(
      "Changed test files are scope evidence, not proof that they ran.",
    )).toBeInTheDocument();
    expect(dialog.querySelectorAll(".pre-merge-section-heading > svg")).toHaveLength(0);
    expect(within(dialog).getByText("Changed test files are scope evidence, not proof that they ran.").tagName).toBe("P");
    const css = readSourceText("src/renderer/src/styles.css");
    const source = /\n\.pre-merge-source \{(?<body>[^}]*)\}/u.exec(css)?.groups?.body ?? "";
    expect(source).not.toMatch(/border|background|font-weight/u);
    expect(css).not.toMatch(/\.pre-merge-[a-z-]+[^{]*\{[^}]*(?:--accent-strong|border: 1px dashed|text-transform: capitalize|background: var\(--surface\))/u);
    expect(run).toHaveBeenCalledWith("git.pr.confidence", {
      type: "git.pr.confidence",
      payload: {
        projectId: "11111111-1111-4111-8111-111111111111",
        conversationId: "22222222-2222-4222-8222-222222222222",
        repositoryPath: ".",
        authorityRef: "33333333-3333-4333-8333-333333333333",
      },
    });

    const close = within(dialog).getByRole("button", {
      name: "Close pre-merge confidence",
    });
    await waitFor(() => expect(close).toHaveFocus());
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("withholds green when evidence is stale even if its prior verdict was ready", async () => {
    render(<PreMergeConfidenceDialog
      open
      projectId="11111111-1111-4111-8111-111111111111"
      repositoryPath="."
      authorityRef="33333333-3333-4333-8333-333333333333"
      run={vi.fn(async () => result(confidence({
        generatedAt: "2020-01-01T00:00:00.000Z",
      })))}
      onClose={vi.fn()}
    />);

    expect(await screen.findByText(/evidence has expired/iu)).toBeVisible();
    expect(summaryRow("Required by GitHub")).toHaveTextContent("Unknown");
    expect(summaryRow("Inertia’s strict standard")).toHaveTextContent("Unknown");
    expect(screen.queryByText("Passed")).not.toBeInTheDocument();
    expect(screen.queryByText("Met")).not.toBeInTheDocument();
    expect(document.querySelector("time")).toHaveAttribute("dateTime", "2020-01-01T00:00:00.000Z");
  });

  it("invalidates a prior green result when exact-head refresh fails", async () => {
    const run = vi.fn()
      .mockResolvedValueOnce(result(confidence()))
      .mockRejectedValueOnce(new Error("GitHub revalidation failed."));
    render(<PreMergeConfidenceDialog
      open
      projectId="11111111-1111-4111-8111-111111111111"
      repositoryPath="."
      authorityRef="33333333-3333-4333-8333-333333333333"
      run={run}
      onClose={vi.fn()}
    />);

    const initial = await screen.findByRole("dialog", { name: "Pull request #42" });
    fireEvent.click(within(initial).getByRole("button", {
      name: "Refresh pre-merge evidence",
    }));

    await screen.findByRole("button", { name: "Retry" });
    expect(summaryRow("Required by GitHub")).toHaveTextContent("Unknown");
    expect(screen.queryByText("Passed")).not.toBeInTheDocument();
    expect(document.querySelector("time")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("GitHub revalidation failed.");
  });

  it("keeps keyboard focus inside the dialog while a focused refresh is running", async () => {
    let finishRefresh!: (event: ServerEvent) => void;
    const run = vi.fn()
      .mockResolvedValueOnce(result(confidence()))
      .mockImplementationOnce(() => new Promise<ServerEvent>((resolve) => {
        finishRefresh = resolve;
      }));
    const onClose = vi.fn();
    render(<PreMergeConfidenceDialog
      open
      projectId="11111111-1111-4111-8111-111111111111"
      repositoryPath="."
      authorityRef="33333333-3333-4333-8333-333333333333"
      run={run}
      onClose={onClose}
    />);
    const dialog = await screen.findByRole("dialog", { name: "Pull request #42" });
    const refresh = within(dialog).getByRole("button", {
      name: "Refresh pre-merge evidence",
    });
    refresh.focus();

    fireEvent.click(refresh);

    expect(refresh).toBeDisabled();
    expect(summaryRow("Required by GitHub")).toHaveTextContent("Checking…");
    expect(screen.queryByText("Passed")).not.toBeInTheDocument();
    expect(screen.queryByText("Met")).not.toBeInTheDocument();
    const close = within(dialog).getByRole("button", { name: "Close pre-merge confidence" });
    expect(close).toHaveFocus();

    await act(async () => { finishRefresh(result(confidence())); });
    await waitFor(() => expect(refresh).toHaveFocus());

    refresh.focus();
    fireEvent.click(refresh);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("shows a verified required pass alongside the mixed job counts, strict result and release evidence", async () => {
    const checks: GitPreMergeConfidence["checks"] = mixedPreMergeChecks.map((job) => ({
      name: job.name, workflow: job.workflowName, state: job.conclusion === "SUCCESS" ? "passed" : "skipped",
      startedAt: null, completedAt: null, detailsUrl: null,
    }));
    const platforms = (["Linux", "Windows", "macOS"] as const).map((platform) => ({
      platform, state: "skipped" as const, checks: checks.filter(({ name }) => name.startsWith(platform)),
    }));
    const value = confidence({
      checks, platforms,
      mergeReadiness: { state: "blocked", blockers: ["7 checks are skipped."] },
    });
    const openExternal = vi.fn(async () => undefined);
    Object.defineProperty(window, "inertia", { configurable: true, value: { openExternal } });
    renderDialog(vi.fn(async () => result(value)));
    const dialog = await screen.findByRole("dialog", { name: "Pull request #42" });
    expect(dialog.closest(".pre-merge-backdrop")?.parentElement).toBe(document.body);
    expect(summaryRow("Required by GitHub")).toHaveTextContent("Passed");
    expect(summaryRow("All checks")).toHaveTextContent("23 passed · 7 skipped");
    expect(summaryRow("Local checkout")).toHaveTextContent("Matches PR");
    expect(summaryRow("Inertia’s strict standard")).toHaveTextContent("Not met");
    expect(summaryRow("Release")).toHaveTextContent("Not proven");
    expect(within(summaryRow("Inertia’s strict standard")).getByText("7 checks are skipped.")).toBeVisible();
    const coverage = within(screen.getByRole("group", { name: "Platform coverage" }));
    expect(coverage.getByText("4 passed · 2 skipped")).toBeVisible();
    expect(coverage.getByText("9 passed · 1 skipped")).toBeVisible();
    expect(coverage.getByText("6 passed · 1 skipped")).toBeVisible();
    const skipped = screen.getByText("Skipped jobs (7)").closest("details");
    const passed = screen.getByText("Passed checks (23)").closest("details");
    expect(skipped).not.toHaveAttribute("open");
    expect(passed).not.toHaveAttribute("open");
    expect(skipped?.querySelectorAll("li")).toHaveLength(7);
    expect(passed?.querySelectorAll("li")).toHaveLength(23);
    fireEvent.click(screen.getByRole("button", { name: "Open merge-ready on GitHub" }));
    expect(openExternal).toHaveBeenCalledWith(value.requiredChecks.checks[0]!.detailsUrl);
  });

  it.each([
    ["approval", "pending", "Needs approval"],
    ["pending", "pending", "Pending"],
    ["missing", "missing", "Missing"],
    ["failed", "failed", "Failed"],
    ["skipped", "passed", "Satisfied"],
    ["neutral", "passed", "Satisfied"],
  ] as const)("names and links a required check with the result %s", async (state, overall, label) => {
    const value = confidence();
    value.requiredChecks.state = overall;
    value.requiredChecks.checks[0]!.state = state;
    if (state === "missing") value.requiredChecks.detail = "The required app did not report this check.";
    renderDialog(vi.fn(async () => result(value)));
    await screen.findByRole("dialog", { name: "Pull request #42" });
    expect(summaryRow("Required by GitHub")).toHaveTextContent(label);
    expect(within(summaryRow("Required by GitHub")).getByRole("button", {
      name: "Open merge-ready on GitHub",
    })).toBeVisible();
    if (state === "missing") {
      expect(screen.getByText(/Expected GitHub App #77/u)).toBeVisible();
      expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
    }
  });

  it("lists all required jobs and optional failures without hiding them in closed disclosures", async () => {
    const value = confidence();
    value.requiredChecks.state = "failed";
    value.requiredChecks.checks.push({
      name: "lint", state: "failed", detailsUrl: "https://github.com/openai/codex/pull/42/checks", sourceAppId: null,
    });
    value.checks.push({
      ...value.checks[0]!, state: "failed", name: "optional", detailsUrl: "https://github.com/openai/codex/actions/runs/4",
    });
    value.mergeReadiness = { state: "blocked", blockers: ["The pull request is still a draft."] };
    renderDialog(vi.fn(async () => result(value)));
    expect(await screen.findByRole("button", { name: "Open lint on GitHub" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Open optional on GitHub" })).toBeVisible();
    expect(screen.getByText("The pull request is still a draft.")).toBeVisible();
    expect(summaryRow("All checks")).toHaveTextContent("3 passed · 1 failed");
  });

  it("distinguishes confirmed empty rules from unreadable rules and retries without a stale pass", async () => {
    const value = confidence();
    const run = vi.fn()
      .mockResolvedValueOnce(result(value))
      .mockResolvedValueOnce(result(confidence({
        state: "unavailable", unavailableReason: "No access to branch rules.",
        requiredChecks: { state: "unknown", checks: [], detail: "No access to branch rules." },
      })))
      .mockResolvedValueOnce(result(confidence({
        requiredChecks: { state: "none", checks: [], detail: "No required checks." },
      })));
    renderDialog(run);
    await screen.findByRole("dialog", { name: "Pull request #42" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh pre-merge evidence" }));
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(summaryRow("Required by GitHub")).toHaveTextContent("Unknown");
    expect(screen.queryByRole("button", { name: "Open merge-ready on GitHub" })).not.toBeInTheDocument();
    expect(screen.getByText("No access to branch rules.")).toBeVisible();
    expect(document.querySelector("time")).toHaveAttribute("dateTime", value.generatedAt);
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => expect(summaryRow("Required by GitHub")).toHaveTextContent("None required"));
    expect(screen.getByRole("button", { name: "Refresh pre-merge evidence" })).toHaveFocus();
  });

  it("ignores an older response after moving to another repository and resets its time", async () => {
    let finish!: (value: ServerEvent) => void;
    const run = vi.fn()
      .mockResolvedValueOnce(result(confidence()))
      .mockImplementationOnce(() => new Promise<ServerEvent>((resolve) => { finish = resolve; }))
      .mockRejectedValueOnce(new Error("New repository unavailable."));
    const { rerender } = renderDialog(run);
    await screen.findByRole("dialog", { name: "Pull request #42" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh pre-merge evidence" }));
    rerender(<PreMergeConfidenceDialog open projectId="p" repositoryPath="other" authorityRef="different"
      run={run} onClose={vi.fn()} />);
    await screen.findByText("New repository unavailable.");
    await act(async () => { finish(result(confidence())); });
    expect(screen.queryByRole("dialog", { name: "Pull request #42" })).not.toBeInTheDocument();
    expect(summaryRow("Required by GitHub")).toHaveTextContent("Unknown");
    expect(document.querySelector("time")).toBeNull();
  });

  it("retires the complete snapshot at one minute and keeps keyboard focus in the portal", async () => {
    vi.useFakeTimers();
    const value = confidence();
    await act(async () => { renderDialog(async () => result(value)); });
    const link = screen.getByRole("button", { name: "Open merge-ready on GitHub" });
    link.focus();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(summaryRow("Required by GitHub")).toHaveTextContent("Unknown");
    expect(summaryRow("Inertia’s strict standard")).toHaveTextContent("Unknown");
    expect(link).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Refresh pre-merge evidence" })).toHaveFocus();
  });

  it("expires the last successful timestamp even when a refresh failed", async () => {
    vi.useFakeTimers();
    const run = vi.fn().mockResolvedValueOnce(result(confidence())).mockRejectedValueOnce(new Error("Offline"));
    await act(async () => { renderDialog(run); });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Refresh pre-merge evidence" })); });
    expect(screen.getByText("Offline")).toBeVisible();
    expect(document.querySelector("time")?.parentElement).not.toHaveTextContent("stale");
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(document.querySelector("time")?.parentElement).toHaveTextContent("stale");
    expect(screen.getByText("Offline")).toBeVisible();
  });

  it("rearms expiry when the wall clock moves backwards during a refresh", async () => {
    vi.useFakeTimers();
    const value = confidence();
    await act(async () => { renderDialog(async () => result(value)); });
    vi.setSystemTime(Date.now() - 2_000);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(summaryRow("Required by GitHub")).toHaveTextContent("Passed");
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(summaryRow("Required by GitHub")).toHaveTextContent("Unknown");
  });

  it("keeps an unresolved Codex thread and skipped platform unmistakably blocking", async () => {
    const thread = {
      id: "thread-1",
      path: "src/server/git/github-pre-merge.ts",
      line: 91,
      author: "chatgpt-codex-connector",
      body: "Revalidate the GitHub head after loading review threads.",
      url: "https://github.com/openai/codex/pull/42#discussion_r1",
      codex: true,
      outdated: true,
    } as const;
    const openExternal = vi.fn(async () => undefined);
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { openExternal },
    });
    render(<PreMergeConfidenceDialog
      open
      projectId="11111111-1111-4111-8111-111111111111"
      repositoryPath="."
      authorityRef="33333333-3333-4333-8333-333333333333"
      run={vi.fn(async () => result(confidence({
        platforms: [
          { platform: "Linux", state: "passed", checks: [{ name: "Linux x64", state: "passed" }] },
          { platform: "Windows", state: "skipped", checks: [{ name: "Windows x64", state: "skipped" }] },
          { platform: "macOS", state: "missing", checks: [] },
        ],
        reviewThreads: [thread],
        mergeReadiness: {
          state: "blocked",
          blockers: [
            "Windows coverage is skipped.",
            "macOS coverage is missing.",
            "1 actionable review thread remains.",
          ],
        },
      })))}
      onClose={vi.fn()}
    />);

    const dialog = await screen.findByRole("dialog", { name: "Pull request #42" });
    expect(within(dialog).getByText("1 Codex · 0 other unresolved"))
      .toBeInTheDocument();
    expect(within(dialog).getByText(thread.body)).toBeInTheDocument();
    expect(within(dialog).getByText("Outdated position")).toBeInTheDocument();
    expect(within(dialog).getByText("0 passed · 1 skipped")).toBeVisible();
    expect(within(dialog).getAllByText("Missing").length).toBeGreaterThan(0);
    const reasons = within(summaryRow("Inertia’s strict standard")).getByText("3 reasons");
    expect(reasons.closest("details")).toHaveAttribute("open");
    fireEvent.click(reasons);
    expect(reasons.closest("details")).not.toHaveAttribute("open");
    expect(within(dialog).getByText("1 actionable review thread remains."))
      .toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Open thread" }));
    await waitFor(() => expect(openExternal).toHaveBeenCalledWith(thread.url));
  });
});
