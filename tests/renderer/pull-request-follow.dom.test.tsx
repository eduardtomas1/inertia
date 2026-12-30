import { fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PreMergeConfidenceDialog } from "../../src/renderer/src/components/PreMergeConfidenceDialog";
import { useComposerPrefill } from "../../src/renderer/src/components/composer/useComposerPrefill";
import { FollowPullRequestButton } from "../../src/renderer/src/components/pull-request-follow/FollowPullRequestButton";
import PullRequestNotice from "../../src/renderer/src/components/pull-request-follow/PullRequestNotice";
import { PullRequestRow } from "../../src/renderer/src/components/pull-request-follow/PullRequestRow";
import { StatusItem, StatusSurface, StatusSurfaceProvider } from "../../src/renderer/src/components/status-surface/StatusSurface";
import ChatDetailsCard from "../../src/renderer/src/components/workspace-header/details/ChatDetailsCard";
import { useConversationCommands } from "../../src/renderer/src/hooks/useConversationCommands";
import type { CommandRunner } from "../../src/renderer/src/lib/runtimeCommands";
import type { GitPreMergeConfidence, ServerEvent } from "../../src/shared/contracts";
import type { PullRequestFollow } from "../../src/shared/pull-request-follow";
import { conversation, dismissedRun, project, renderSidebar, runningRun, snapshot } from "./sidebar-work-fixtures";
import { link, WATCHED_ID, WATCHER_ID } from "./watcher-fixtures";

const chat = conversation("followed", "Review the release", new Date());
const authorityRef = crypto.randomUUID();
const head = "b".repeat(40);
const url = "https://github.com/acme/widgets/pull/834";
const scope = { projectId: project.id, conversationId: chat.id };
const ok: ServerEvent = { type: "request.ok", requestId: "request" };
const healthy: PullRequestFollow = {
  host: "github.com", repository: "acme/widgets", number: 834, linkId: crypto.randomUUID(),
  repositoryPath: "nested/repo", head, state: "open", required: "pending", checkProblems: [],
  conflict: false, review: "none", unresolved: 0, problem: null, alertId: null, alertReason: null,
  lastSuccessfulAt: new Date().toISOString(), nextPollAt: new Date(Date.now() + 120_000).toISOString(),
};
const blocked: PullRequestFollow = {
  ...healthy, required: "failed", checkProblems: [{ name: "merge-ready", state: "failed" }],
  alertId: crypto.randomUUID(), alertReason: "Failed · merge-ready",
};
const baseline = { ...blocked, alertId: null, alertReason: null };
const github = {
  repository: healthy.repository, number: healthy.number, url, title: "Check the release",
  state: "OPEN", head, headBranch: "feature", baseBranch: "main", draft: false,
  mergeState: "BLOCKED", reviewDecision: null, updatedAt: new Date().toISOString(),
};
function evidence(changes: Partial<GitPreMergeConfidence> = {}): GitPreMergeConfidence {
  return {
    generatedAt: new Date().toISOString(), state: "ready", unavailableReason: null,
    local: { branch: "feature", head, dirty: false, files: [], filesTruncated: false },
    github, identity: { state: "exact", detail: "Matched" },
    requiredChecks: { state: "failed", detail: "Failed", checks: [
      { name: "merge-ready", state: "failed", detailsUrl: null, sourceAppId: 7 },
    ] },
    checks: [], checksTruncated: false, platforms: [], reviewThreads: [], reviewThreadsTruncated: false,
    files: [], totalFiles: 0, filesTruncated: false, areas: [], changedTestFiles: [], focusedTestChecks: [],
    bundle: { state: "not-published", summary: "Not available" }, authorClaim: null,
    mergeReadiness: { state: "blocked", blockers: ["Required check failed"] },
    releaseReadiness: { state: "not-proven", detail: "No release evidence" },
    ...changes,
  };
}

function runner(value = evidence()) {
  return vi.fn<CommandRunner>(async (_key, command) => {
    if (command.type === "git.workspace.refresh") {
      return {
        type: "request.result", requestId: "request", result: { kind: "git.workspace.status", status: {
          files: 0, insertions: 0, deletions: 0, scannedDirectories: 2, skippedDirectories: 0,
          discoveredRepositories: 1, repositoryLimit: 100, partial: false, truncated: false, issues: [],
          repositories: [{
            repositoryPath: healthy.repositoryPath, authorityRef, state: "ready", error: null, branch: "feature",
            upstream: "origin/feature", ahead: 0, behind: 0, hasRemote: true, files: [], insertions: 0, deletions: 0,
            clean: true, truncated: false,
          }],
        } },
      };
    }
    if (command.type === "git.pr.confidence") {
      return { type: "request.result", requestId: "request", result: { kind: "git.pr.confidence", confidence: value } };
    }
    return ok;
  });
}

function MessageBox(): React.JSX.Element {
  const [message, setMessage] = useState("Existing draft");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const draftValueRef = useRef(message);
  const conversationIdRef = useRef(chat.id);
  useComposerPrefill({
    conversation: chat, draftValueRef, conversationIdRef, groupDraftBusy: false, flushDraftPersistence: vi.fn(),
    markEditorChanged: vi.fn(), persistDraftChange: vi.fn(), setMessage, textareaRef,
  });
  return <textarea readOnly ref={textareaRef} value={message} />;
}

function Notice({ run, follow = blocked, approval = false, composer = true }: {
  run: CommandRunner;
  follow?: PullRequestFollow | null;
  approval?: boolean;
  composer?: boolean;
}) {
  return <StatusSurfaceProvider scope={chat.id}>
    {follow && <PullRequestNotice {...scope} run={run} follow={follow} />}
    {approval && <StatusItem id="approval" kind="approval" title="Approve changes" icon={null} />}
    <StatusSurface onReturnFocus={() => screen.queryByRole("textbox")?.focus()} />
    {composer && <MessageBox />}
  </StatusSurfaceProvider>;
}

function Details({ run, follow }: { run: CommandRunner; follow: PullRequestFollow | null }) {
  return <div className="chat-details-card" role="region" aria-label="Chat details" tabIndex={-1}>
    {follow && <PullRequestRow {...scope} run={run} follow={follow} />}
  </div>;
}

const openExternal = vi.fn(async () => undefined);
beforeEach(() => {
  openExternal.mockClear();
  Object.defineProperty(window, "inertia", { configurable: true, value: { openExternal } });
});
afterEach(() => {
  Reflect.deleteProperty(window, "inertia");
});

describe("following a PR from Confidence", () => {
  it("only follows after the user picks a verified PR, with both the displayed head and repository authority", async () => {
    const run = runner();
    const props = { ...scope, authorityRef, repositoryPath: healthy.repositoryPath, run, onClose: vi.fn() };
    const view = render(<PreMergeConfidenceDialog open {...props} />);
    const button = await screen.findByRole("button", { name: "Follow this PR" });
    expect(run).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    expect(run.mock.calls[1]?.[1]).toEqual({
      type: "git.pr.follow", payload: {
        ...scope, authorityRef, repositoryPath: healthy.repositoryPath, action: "follow",
        expected: { host: "github.com", repository: healthy.repository, number: healthy.number, head },
      },
    });
    view.rerender(<PreMergeConfidenceDialog open {...props} pullRequestFollow={baseline} />);
    const stop = await screen.findByRole("button", { name: "Stop following #834" });
    await waitFor(() => expect(stop).not.toHaveAttribute("aria-disabled", "true"));
    expect(run).toHaveBeenCalledTimes(2);
    fireEvent.click(stop);
    await waitFor(() => expect(run.mock.calls[2]?.[1]).toEqual({
      type: "git.pr.follow", payload: { ...scope, action: "unfollow", linkId: blocked.linkId },
    }));
  });

  it("refuses stale, non-open, mismatched and unverified evidence", () => {
    const run = runner();
    const props = { ...scope, run, repositoryPath: ".", authorityRef, setError: vi.fn() };
    const view = render(<FollowPullRequestButton {...props} confidence={null} stale={false} />);
    expect(screen.queryByRole("button")).toBeNull();
    for (const [confidence, stale] of [
      [evidence(), true],
      [evidence({ github: { ...github, state: "MERGED" } }), false],
      [evidence({ github: { ...github, head: "a".repeat(40) } }), false],
      [evidence({ identity: { state: "changed", detail: "Changed" } }), false],
    ] as const) {
      view.rerender(<FollowPullRequestButton {...props} confidence={confidence} stale={stale} />);
      const button = screen.getByRole("button", { name: "Follow this PR" });
      expect(button).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(button);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("expires an already open evidence view as soon as the linked PR moves", async () => {
    const run = runner();
    const props = { ...scope, authorityRef, repositoryPath: healthy.repositoryPath, run, onClose: vi.fn() };
    const view = render(<PreMergeConfidenceDialog open {...props} pullRequestFollow={healthy} />);
    expect(await screen.findByText("merge-ready")).toBeVisible();
    view.rerender(<PreMergeConfidenceDialog open {...props} pullRequestFollow={{
      ...healthy, head: "f".repeat(40), required: "unknown", problem: "head-changed",
    }} />);
    expect(screen.queryByText("merge-ready")).toBeNull();
    expect(screen.getByText(/The evidence has expired/u)).toBeVisible();
    for (const problem of ["incomplete", "unavailable"] as const) {
      view.rerender(<PreMergeConfidenceDialog open {...props} pullRequestFollow={{
        ...healthy, problem, lastSuccessfulAt: null, required: "unknown",
      }} />);
      expect(screen.queryByText("merge-ready")).toBeNull();
      expect(screen.getByText(/The evidence has expired/u)).toBeVisible();
    }
    expect(run).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Refresh pre-merge evidence" }));
    expect(await screen.findByText("merge-ready")).toBeVisible();
    expect(screen.queryByText(/The evidence has expired/u)).toBeNull();
  });

  it.each(["unavailable", "signed-out", "rate-limited", "incomplete", "head-changed"] as const)(
    "keeps fresh evidence for a new head after an older poll was %s",
    async (problem) => {
      const previous = {
        ...healthy, problem, head: "f".repeat(40), lastSuccessfulAt: new Date(Date.now() - 120_000).toISOString(),
      };
      const run = runner();
      const props = { ...scope, authorityRef, repositoryPath: healthy.repositoryPath, run, onClose: vi.fn() };
      const view = render(<PreMergeConfidenceDialog open {...props} pullRequestFollow={previous} />);
      expect(await screen.findByText("merge-ready")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Refresh pre-merge evidence" }));
      expect(await screen.findByText("merge-ready")).toBeVisible();
      expect(run).toHaveBeenCalledTimes(2);
      view.rerender(<PreMergeConfidenceDialog open {...props} pullRequestFollow={{
        ...previous, problem: null, lastSuccessfulAt: new Date().toISOString(),
      }} />);
      expect(screen.queryByText("merge-ready")).toBeNull();
      expect(screen.getByText(/The evidence has expired/u)).toBeVisible();
    },
  );

  it("explains stale evidence in the actual dialog without enabling follow", async () => {
    const run = runner(evidence({ generatedAt: new Date(0).toISOString() }));
    render(<PreMergeConfidenceDialog open {...scope} authorityRef={authorityRef}
      repositoryPath={healthy.repositoryPath} run={run} onClose={vi.fn()} />);
    const button = await screen.findByRole("button", { name: "Follow this PR" });
    expect(button).toHaveAccessibleDescription("Refresh the evidence before following this pull request.");
    expect(button).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(button);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("acknowledges the opened alert once only after a complete refresh", async () => {
    const run = runner(evidence({
      state: "unavailable", unavailableReason: "Required checks are unavailable",
      requiredChecks: { state: "unknown", detail: "Not available", checks: [] },
    }));
    render(<Notice run={run} />);
    fireEvent.click(screen.getByRole("button", { name: "View evidence" }));
    const dialog = await screen.findByRole("dialog", { name: "Pull request #834" });
    const refresh = within(dialog).getByRole("button", { name: "Refresh pre-merge evidence" });
    const refreshWith = async (confidence: GitPreMergeConfidence) => {
      run.mockResolvedValueOnce({ type: "request.result", requestId: "refresh", result: { kind: "git.pr.confidence", confidence } });
      fireEvent.click(refresh);
      await waitFor(() => expect(refresh).toBeEnabled());
    };
    expect(run).toHaveBeenCalledTimes(2);
    await refreshWith(evidence({ state: "unavailable", unavailableReason: "Missing reviews" }));
    await refreshWith(evidence({ reviewThreadsTruncated: true }));
    expect(run).toHaveBeenCalledTimes(4);
    await refreshWith(evidence());
    await waitFor(() => expect(run.mock.calls[5]?.[1]).toMatchObject({
      type: "git.pr.follow", payload: { action: "acknowledge", alertId: blocked.alertId },
    }));
    await refreshWith(evidence());
    expect(run).toHaveBeenCalledTimes(7);
  });

  it("does not acknowledge a different alert arriving while evidence is open", async () => {
    const run = runner(evidence({ state: "unavailable", reviewThreadsTruncated: true }));
    const view = render(<Notice run={run} />);
    fireEvent.click(screen.getByRole("button", { name: "View evidence" }));
    const dialog = await screen.findByRole("dialog", { name: "Pull request #834" });
    const next = { ...blocked, alertId: crypto.randomUUID(), alertReason: "Changes requested" };
    view.rerender(<Notice run={run} follow={next} />);
    run.mockResolvedValueOnce({ type: "request.result", requestId: "refresh", result: { kind: "git.pr.confidence", confidence: evidence() } });
    const refresh = within(dialog).getByRole("button", { name: "Refresh pre-merge evidence" });
    fireEvent.click(refresh);
    await waitFor(() => expect(refresh).toBeEnabled());
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.getByRole("group", { name: "PR #834 · Changes requested" })).toBeVisible();
    expect(run.mock.calls.map(([, command]) => command.type)).toEqual(["git.workspace.refresh", "git.pr.confidence", "git.pr.confidence"]);
  });

  it.each(["notice", "details"] as const)("returns focus after stopping from %s when its trigger is removed", async (entry) => {
    const run = runner();
    const surface = (follow: PullRequestFollow | null) => entry === "notice"
      ? <Notice run={run} follow={follow} /> : <Details run={run} follow={follow} />;
    const view = render(surface(blocked));
    const trigger = screen.getByRole("button", { name: entry === "notice" ? "View evidence" : /^PR #834 ·/u });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Pull request #834" });
    const stop = within(dialog).getByRole("button", { name: "Stop following #834" });
    stop.focus();
    fireEvent.click(stop);
    await waitFor(() => expect(run.mock.calls.at(-1)?.[1]).toMatchObject({
      type: "git.pr.follow", payload: { action: "unfollow", linkId: blocked.linkId },
    }));
    view.rerender(surface(null));
    expect(screen.queryByRole("dialog")).toBeNull();
    const destination = entry === "notice" ? screen.getByRole("textbox") : screen.getByRole("region", { name: "Chat details" });
    await waitFor(() => expect(destination).toHaveFocus());
  });
});

describe("linked chat attention and recovery", () => {
  it("shows a known failing baseline in Details and only raises the group for a new alert", () => {
    const group = { id: "group-release", name: "Release" };
    const other = conversation("other", "Other chat", new Date());
    const linked = { ...chat, group: { ...group, order: 1 }, pullRequestFollow: baseline };
    const sibling = conversation("release-docs", "Release docs", new Date(), { group: { ...group, order: 2 } });
    const view = renderSidebar([other, linked, sibling]);
    const details = render(<Details run={runner()} follow={baseline} />);
    expect(screen.getByRole("button", { name: /PR #834 · Required check failed/u })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Review the release,/u }).closest("[data-work-section]"))
      .toHaveAttribute("data-work-section", "idle");
    details.unmount();
    view.rerenderSnapshot(snapshot([other, { ...linked, pullRequestFollow: blocked }, sibling]));
    const heading = screen.getByRole("button", { name: "Release, group of 2 chats" });
    expect(heading.closest("[data-work-section]")).toHaveAttribute("data-work-section", "needs-you");
    fireEvent.click(heading);
    const collapsed = screen.getByRole("button", { name: "Release, group of 2 chats, a pull request needs attention" });
    expect(collapsed.querySelector(".work-group-cue")).toHaveAttribute("data-status", "pull-request");
    fireEvent.click(collapsed);
  });

  it("raises an idle parent for a nested watcher’s PR alert, then restores its section after dismissal", () => {
    const parent = conversation(WATCHED_ID, "Refactor parser", new Date());
    const watcher = conversation(WATCHER_ID, "Watcher · Reviewer · Refactor parser", new Date(), { pullRequestFollow: blocked });
    const view = renderSidebar([parent, watcher]);
    const watchers = [link({ projectId: project.id })];
    view.rerenderSnapshot({ ...snapshot([parent, watcher]), watchers });
    const parentRow = () => screen.getByRole("button", { name: /^Refactor parser,/u });
    expect(parentRow().closest("[data-work-section]")).toHaveAttribute("data-work-section", "needs-you");
    const nested = screen.getByRole("button", { name: /^Watcher · Reviewer, watching Refactor parser,.*PR #834/u });
    expect(nested.querySelector('[data-work-status="pull-request"]')).not.toBeNull();
    expect(nested).toHaveTextContent("Failed · merge-ready");
    view.rerenderSnapshot({ ...snapshot([parent, { ...watcher, pullRequestFollow: healthy }]), watchers });
    expect(parentRow().closest("[data-work-section]")).toHaveAttribute("data-work-section", "idle");
  });

  it("keeps settle, reopen and PR dismissal independent of a successful run", async () => {
    const linked = { ...chat, pullRequestFollow: blocked };
    const runs = [{ ...dismissedRun(linked), status: "succeeded" as const, attentionState: "seen" as const }];
    const run = runner();
    const { result } = renderHook(() => useConversationCommands({
      run, snapshot: snapshot([linked], runs), confirmDestructiveActions: false,
    }));
    const view = renderSidebar([linked], undefined, runs);
    view.props.onDismissPullRequestAlert.mockImplementation(result.current.menu.onDismissPullRequestAlert);
    const row = () => screen.getByRole("button", { name: /^Review the release,/u });
    const menuForRow = async () => {
      fireEvent.contextMenu(row());
      return within(await screen.findByRole("menu", { name: "Thread actions for Review the release" }));
    };
    const menu = await menuForRow();
    expect(menu.queryByRole("menuitem", { name: "Acknowledge" })).toBeNull();
    const settle = menu.getByRole("menuitem", { name: "Settle thread" });
    expect(settle).toHaveAccessibleDescription(/keeps the pull request alert in Needs you/u);
    fireEvent.click(settle);
    expect(view.props.onSettleConversation).toHaveBeenCalledWith(linked);
    const settled = { ...linked, settledAt: new Date().toISOString() };
    view.rerenderSnapshot(snapshot([settled], runs));
    expect(row()).toHaveTextContent("Settled · PR #834 · Failed · merge-ready");
    expect(row().closest("[data-work-section]")).toHaveAttribute("data-work-section", "needs-you");
    const settledMenu = await menuForRow();
    fireEvent.click(settledMenu.getByRole("menuitem", { name: "Reopen thread" }));
    expect(view.props.onRestoreConversation).toHaveBeenCalledWith(settled);
    expect(run).not.toHaveBeenCalled();
    view.rerenderSnapshot(snapshot([linked], runs));
    expect(row()).not.toHaveTextContent("Settled ·");
    expect(row()).toHaveTextContent("PR #834");
    const reopenedMenu = await menuForRow();
    fireEvent.click(reopenedMenu.getByRole("menuitem", { name: "Dismiss PR #834 alert" }));
    expect(run.mock.calls[0]?.[1]).toEqual({
      type: "git.pr.follow", payload: { ...scope, action: "acknowledge", linkId: blocked.linkId, alertId: blocked.alertId },
    });
    expect(view.props.onAcknowledgeRun).not.toHaveBeenCalled();
    view.rerenderSnapshot(snapshot([{ ...settled, pullRequestFollow: healthy }], runs));
    expect(screen.getByRole("button", { name: /^Settled/u })).toBeInTheDocument();
    view.rerenderSnapshot(snapshot([{ ...settled, pullRequestFollow: { ...blocked, alertId: crypto.randomUUID() } }], runs));
    expect(row().closest("[data-work-section]")).toHaveAttribute("data-work-section", "needs-you");
  });

  it("only raises a blocked chat, keeping agent requests ahead of PR alerts and avoiding a chat failure label", () => {
    const idle = conversation("idle", "Quiet chat", new Date(), { pullRequestFollow: healthy });
    const waiting = conversation("waiting", "Approval needed", new Date(), {
      status: "needs-input", attentionKind: "approval", pendingApproval: true, pullRequestFollow: blocked,
    });
    const review = { ...chat, pullRequestFollow: blocked, snoozedUntil: new Date(Date.now() + 60_000).toISOString(), settledAt: new Date().toISOString() };
    renderSidebar([idle, review, waiting], undefined, [runningRun(waiting)]);
    const row = screen.getByRole("button", { name: /^Review the release,/u });
    expect(row.closest("[data-work-section]")).toHaveAttribute("data-work-section", "needs-you");
    expect(row.querySelector(".activity-thread-context-text")).toHaveTextContent("PR #834 · Failed · merge-ready");
    expect(row.querySelector('[data-work-status="pull-request"]')).not.toBeNull();
    expect(row).not.toHaveAccessibleName(/chat failed/iu);
    const quiet = screen.getByRole("button", { name: /^Quiet chat,/u });
    expect(quiet.closest("[data-work-section]")).toHaveAttribute("data-work-section", "idle");
    expect(quiet).not.toHaveTextContent(/PR #/u);
    const approval = screen.getByRole("button", { name: /^Approval needed,/u });
    expect(approval.querySelector('[data-work-status="approval"]')).not.toBeNull();
    expect(approval).not.toHaveTextContent(/PR #/u);
  });

  it("appends only a safe draft, sends nothing, yields to approvals and dismisses exactly the visible alert", async () => {
    const run = runner();
    const view = render(<Notice run={run} approval />);
    expect(screen.getByRole("group", { name: "Approve changes" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "View evidence" })).toBeNull();
    view.rerender(<Notice run={run} />);
    fireEvent.click(screen.getByRole("button", { name: "Draft request" }));
    const value = (screen.getByRole("textbox") as HTMLTextAreaElement).value;
    expect(value).toContain(`Existing draft\n\nPlease investigate the blockers on ${url} at ${head}`);
    expect(value).not.toContain("merge-ready");
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss pull request alert" }));
    expect(run.mock.calls[0]?.[1]).toEqual({
      type: "git.pr.follow", payload: { ...scope, action: "acknowledge", linkId: blocked.linkId, alertId: blocked.alertId },
    });
    view.rerender(<Notice run={run} follow={healthy} />);
    expect(screen.queryByRole("button", { name: "View evidence" })).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("opens current evidence for the nested repository and acknowledges it once without closing the dialog", async () => {
    const run = runner();
    const view = render(<Notice run={run} />);
    fireEvent.click(screen.getByRole("button", { name: "View evidence" }));
    const dialog = await screen.findByRole("dialog", { name: "Pull request #834" });
    expect(run.mock.calls[1]?.[1]).toEqual({
      type: "git.pr.confidence", payload: { ...scope, authorityRef, repositoryPath: healthy.repositoryPath },
    });
    await waitFor(() => expect(run.mock.calls[2]?.[1]).toMatchObject({
      type: "git.pr.follow", payload: { action: "acknowledge", alertId: blocked.alertId },
    }));
    view.rerender(<Notice run={run} follow={healthy} />);
    expect(dialog).toBeVisible();
    expect(run).toHaveBeenCalledTimes(3);
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveFocus());
  });

  it("never displays a different checkout’s PR or acknowledges its stale evidence", async () => {
    const run = runner(evidence({ github: { ...github, number: 42, url: "https://github.com/acme/widgets/pull/42" } }));
    render(<Notice run={run} />);
    fireEvent.click(screen.getByRole("button", { name: "View evidence" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer matches acme/widgets#834");
    expect(screen.queryByText("Pull request #42")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open PR #834" }));
    expect(openExternal).toHaveBeenCalledWith(url);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("keeps evidence available after checkout or draft errors and clears them for new alerts", async () => {
    const run = runner().mockRejectedValueOnce(new Error("Offline"));
    const view = render(<Notice run={run} composer={false} />);
    fireEvent.click(screen.getByRole("button", { name: "View evidence" }));
    expect(await screen.findByRole("button", { name: "Open on GitHub" })).toBeVisible();
    expect(screen.getByRole("button", { name: "View evidence" })).toBeVisible();
    const next = { ...blocked, alertId: crypto.randomUUID(), alertReason: "Changes requested" };
    view.rerender(<Notice run={run} follow={next} composer={false} />);
    expect(screen.queryByRole("button", { name: "Open on GitHub" })).toBeNull();
    expect(screen.queryAllByText(/This checkout is unavailable/u)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Draft request" }));
    expect(screen.getByRole("button", { name: /Open this chat’s message box/u })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "View evidence" }));
    expect(await screen.findByRole("dialog", { name: "Pull request #834" })).toBeVisible();
    await waitFor(() => expect(run.mock.calls.at(-1)?.[1]).toMatchObject({
      type: "git.pr.follow", payload: { action: "acknowledge", alertId: next.alertId },
    }));
  });

  it("lets a disconnected user retry dismissal without reporting a changed link", async () => {
    const run = runner().mockRejectedValueOnce(new Error("Disconnected"));
    render(<Notice run={run} />);
    const dismiss = () => screen.getByRole("button", { name: "Dismiss pull request alert" });
    fireEvent.click(dismiss());
    expect(await screen.findByRole("button", { name: /Could not dismiss this alert. Check your connection/u })).toBeVisible();
    expect(screen.queryAllByText(/The linked PR changed/u)).toHaveLength(0);
    fireEvent.click(dismiss());
    await waitFor(() => expect(screen.queryAllByText(/Could not dismiss this alert/u)).toHaveLength(0));
    expect(run.mock.calls.map(([, command]) => command)).toEqual(Array(2).fill({
      type: "git.pr.follow", payload: { ...scope, action: "acknowledge", linkId: blocked.linkId, alertId: blocked.alertId },
    }));
  });

  it("uses the server’s rate-limit hint and clears failed actions after a successful poll", async () => {
    const run = runner().mockRejectedValueOnce(new Error("Offline"));
    const view = render(<Details run={run} follow={healthy} />);
    const select = (name: string) => {
      fireEvent.click(screen.getByRole("button", { name: "Pull request actions" }));
      fireEvent.click(screen.getByRole("menuitem", { name }));
    };
    select("Refresh");
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not refresh this PR");
    const limited = { ...healthy, problem: "rate-limited" as const };
    view.rerender(<Details run={run} follow={limited} />);
    expect(screen.getByRole("button", { name: /GitHub rate limit reached/u })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    run.mockRejectedValueOnce(new Error("Rate limited"));
    select("Retry");
    await waitFor(() => expect(screen.getByRole("button", { name: /GitHub rate limit reached/u })).toHaveAttribute("aria-busy", "false"));
    expect(screen.queryByRole("alert")).toBeNull();
    view.rerender(<Details run={run} follow={healthy} />);
    expect(screen.queryByRole("alert")).toBeNull();
    run.mockRejectedValueOnce(new Error("Disconnected"));
    select("Stop following");
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not remove the PR link. Check your connection");
    view.rerender(<Details run={run} follow={{
      ...healthy, required: "passed", lastSuccessfulAt: new Date(Date.parse(healthy.lastSuccessfulAt!) + 1000).toISOString(),
    }} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: /Required checks passed/u })).toBeVisible();
  });

  it("displays the last successful check after an outage, retries, and keeps terminal links easy to remove", async () => {
    const run = runner();
    const stale: PullRequestFollow = {
      ...healthy, problem: "signed-out", lastSuccessfulAt: new Date(Date.now() - 12 * 60_000).toISOString(),
    };
    const view = render(<ChatDetailsCard conversationId={chat.id} checkoutPath="Widgets" gitStatus={null} git={undefined}
      followedPullRequest={{ ...scope, follow: stale, run }} preferredEditor={undefined} detectedEditors={undefined}
      details={null} gitBusy={false} onOpenFolder={vi.fn()} onOpenInEditor={undefined} onAddAction={undefined} />);
    expect(screen.getByRole("button", { name: /Last checked 12m ago.*Sign in to GitHub CLI/u })).toBeVisible();
    const trigger = screen.getByRole("button", { name: "Pull request actions" });
    fireEvent.click(trigger);
    const githubButton = screen.getByRole("menuitem", { name: "Open on GitHub" });
    expect(githubButton).toHaveFocus();
    fireEvent.keyDown(githubButton, { key: "Escape" });
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "Retry" }));
    expect(run.mock.calls[0]?.[1]).toEqual({
      type: "git.pr.follow", payload: { ...scope, action: "refresh", linkId: healthy.linkId },
    });
    view.rerender(<PullRequestRow {...scope} follow={{ ...healthy, state: "merged", nextPollAt: null }} run={run} />);
    fireEvent.click(screen.getByRole("button", { name: /PR #834 · Merged/u }));
    expect(openExternal).toHaveBeenCalledWith(url);
    await waitFor(() => expect(screen.getByRole("button", { name: "Pull request actions" })).not.toHaveAttribute("aria-disabled", "true"));
    fireEvent.click(screen.getByRole("button", { name: "Pull request actions" }));
    expect(screen.queryByRole("menuitem", { name: /Refresh|Retry/u })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove link" }));
    await waitFor(() => expect(run.mock.calls[1]?.[1]).toMatchObject({ payload: { action: "unfollow", linkId: blocked.linkId } }));
  });
});
