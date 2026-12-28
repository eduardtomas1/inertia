import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import type { readFollowedPullRequest } from "../../src/server/git/github-pull-request-follow";
import {
  failedFollow, FOLLOW_INTERVAL_MS, nextPollAt, observeFollow, type PullRequestObservation,
} from "../../src/server/git/pull-request-follow-state";
import { PULL_REQUEST_FOLLOWS_SCHEMA_VERSION } from "../../src/server/persistence/migrations/pull-request-follows";
import { migrateRuntimeDatabase } from "../../src/server/persistence/migrations/runtime-catalog";
import { RestrictedCliError } from "../../src/server/restricted-cli-runner";
import { PullRequestFollows } from "../../src/server/runtime/pull-request-follows";
import { clientCommandSchema } from "../../src/shared/contracts/client-command";
import { serverEventSchema } from "../../src/shared/contracts/server-event-schema";
import type { PullRequestIdentity } from "../../src/shared/pull-request-follow";

const identity: PullRequestIdentity = { host: "github.com", repository: "acme/widgets", number: 834 };
const head = "a".repeat(40);
const nextHead = "b".repeat(40);
const healthy: PullRequestObservation = {
  head, nodeId: "PR_834", state: "open", baseBranch: "main", headBranch: "feature", headRepository: "contributor/widgets",
  required: { state: "passed", detail: "", checks: [
    { name: "merge-ready", sourceAppId: 1, state: "passed", detailsUrl: null },
    { name: "advisory", sourceAppId: 1, state: "skipped", detailsUrl: null },
  ] },
  review: "approved", unresolved: [], conflict: false, problem: null,
};
const failure: PullRequestObservation = {
  ...healthy,
  required: { state: "failed", detail: "", checks: [
    { name: "merge-ready", sourceAppId: 1, state: "failed", detailsUrl: null },
  ] },
};

describe("pull request follow observations", () => {
  it("uses the first read as a silent baseline and keeps chat-wide blockers across a push", () => {
    const observed: PullRequestObservation = {
      ...failure, conflict: true, review: "changes-requested", changeRequests: ["review"], unresolved: ["thread"],
    };
    const baseline = observeFollow(null, observed, 0);
    expect(baseline.status).toMatchObject({ alertId: null, required: "failed", unresolved: 1, conflict: true });
    expect(observeFollow(baseline, observed, 1).status.alertId).toBeNull();
    const pushed = observeFollow(baseline, {
      ...observed, head: nextHead, required: null, conflict: null, review: "unknown", unresolved: null, problem: "head-changed",
    }, 2);
    const current = { ...observed, head: nextHead, required: healthy.required };
    const unchanged = observeFollow(pushed, current, 3);
    expect(unchanged.status.alertId).toBeNull();
    const followup = observeFollow(unchanged, { ...current, unresolved: ["thread", "other"] }, 4);
    expect(followup.status.alertReason).toBe("Unresolved review comment");
    const failed = observeFollow(followup, { ...observed, head: nextHead, unresolved: ["thread", "other"] }, 5);
    expect(failed.status.alertReason).toBe("Failed · merge-ready");
    const restored = observeFollow(failed, { ...current, unresolved: ["thread", "other"] }, 6);
    expect(restored.status.alertReason).toBe("Unresolved review comment");
    expect(restored.pending).toHaveLength(1);
    expect(observeFollow(restored, current, 7).status.alertId).toBeNull();
  });

  it("gives a missing gate a complete idle interval on the same head before alerting", () => {
    const missing: PullRequestObservation = {
      ...healthy, required: { state: "pending", detail: "", checks: [
        { name: "merge-ready", sourceAppId: 7, state: "missing", detailsUrl: null },
      ] },
    };
    const interval = FOLLOW_INTERVAL_MS;
    const start = observeFollow(null, healthy, 0);
    const working = observeFollow(start, { ...missing, anyChecksPending: true }, interval);
    expect(working.status.alertId).toBeNull();
    expect(working.missingSince).toBeUndefined();
    const quiet = observeFollow(working, missing, 2 * interval);
    expect(quiet.status.checkProblems).toEqual([{ name: "merge-ready", state: "missing" }]);
    expect(observeFollow(quiet, missing, 3 * interval - 1).status.alertId).toBeNull();
    const alert = observeFollow(quiet, missing, 3 * interval);
    expect(alert.status.alertReason).toBe("Missing · merge-ready");
    expect(observeFollow(alert, missing, 4 * interval).status.alertId).toBe(alert.status.alertId);
    const different = observeFollow(alert, { ...missing, head: nextHead }, 4 * interval);
    expect(different.status.alertId).toBeNull();
    expect(different.missingSince).toBe(4 * interval);
    expect(observeFollow(different, healthy, 5 * interval).missingSince).toBeUndefined();
  });

  it("continues at normal cadence when GitHub only returns partial evidence", () => {
    let active = observeFollow(null, healthy, 0);
    for (let time = 1; time <= 10; time++) {
      active = observeFollow(active, { ...healthy, required: null, problem: "incomplete" }, time);
      expect(nextPollAt(active, time)).toBe(time + FOLLOW_INTERVAL_MS);
      expect(active.status.lastSuccessfulAt).toBe(new Date(0).toISOString());
    }
  });

  it("only raises a new blocker once, keeps partial reads quiet, and resets after recovery or a new head", () => {
    const start = observeFollow(null, healthy, 0);
    expect(start.status).toMatchObject({ alertId: null, alertReason: null, required: "passed" });
    const first = observeFollow(start, failure, 1);
    expect(first.status.alertReason).toBe("Failed · merge-ready");
    expect(observeFollow(first, failure, 2).status.alertId).toBe(first.status.alertId);
    const acknowledged = { ...first, pending: [], status: { ...first.status, alertId: null, alertReason: null } };
    const partial = observeFollow(acknowledged, { ...failure, problem: "incomplete", required: null }, 3);
    expect(partial.status).toMatchObject({ required: "unknown", alertId: null, lastSuccessfulAt: first.status.lastSuccessfulAt });
    expect(observeFollow(partial, failure, 4).status.alertId).toBeNull();
    const review = observeFollow(partial, { ...failure, review: "changes-requested" }, 5);
    expect(review.status.alertReason).toBe("Changes requested");
    expect(review.status.alertId).not.toBe(first.status.alertId);
    const clear = observeFollow(review, healthy, 6);
    expect(clear.status.alertId).toBeNull();
    expect(observeFollow(clear, failure, 7).status.alertId).toBeTruthy();
    expect(observeFollow(acknowledged, { ...failure, head: nextHead }, 8).status.alertReason).toBe("Failed · merge-ready");
  });

  it("distinguishes new unresolved threads, actionable checks, conflicts, and nonblocking states", () => {
    const initial = observeFollow(null, { ...healthy, unresolved: ["1"] }, 0);
    const second = observeFollow(initial, { ...healthy, unresolved: ["2"] }, 1);
    expect(second.status.alertReason).toBe("Unresolved review comment");
    expect(second.status.alertId).not.toEqual(initial.status.alertId);
    expect(observeFollow(second, { ...healthy, unresolved: null, problem: "incomplete" }, 2).status.alertId).toBe(second.status.alertId);
    expect(observeFollow(second, { ...healthy, conflict: true }, 3).status.alertReason).toBe("Merge conflict");
    expect(observeFollow(initial, { ...healthy, review: "required" }, 4).status.alertReason).toBe("Review required");
    for (const state of ["pending", "skipped", "neutral", "approval", "missing", "cancelled"] as const) {
      const current = observeFollow(initial, {
        ...healthy, required: { state: "pending", detail: "", checks: [
          { name: "publish\n\u202e", state, sourceAppId: 5, detailsUrl: null },
        ] },
      }, 0);
      expect(Boolean(current.status.alertId)).toBe(["approval", "cancelled"].includes(state));
      expect(current.status.alertReason ?? "").not.toMatch(/[\n\u202e]/u);
    }
  });

  it("keeps the newest blocker visible across repeated observations and backs off on unstable heads", () => {
    const first = observeFollow(null, failure, 0);
    const attention = { ...failure, conflict: true };
    const second = observeFollow(first, attention, 1);
    expect(second.status.alertReason).toBe("Merge conflict");
    const unchanged = observeFollow(second, attention, 2);
    expect(unchanged.status).toMatchObject({ alertId: second.status.alertId, alertReason: "Merge conflict" });
    const unstable: PullRequestObservation = {
      ...healthy, head: nextHead, required: null, review: "unknown", conflict: null, unresolved: null, problem: "head-changed",
    };
    const moved = observeFollow(unchanged, unstable, 3);
    expect(moved.status).toMatchObject({ alertId: second.status.alertId, alertReason: "Merge conflict", required: "unknown" });
    expect(nextPollAt(moved, 3)).toBe(10_003);
    expect(nextPollAt(observeFollow(moved, unstable, 4), 4)).toBe(20_004);
  });

  it("raises a second review on the same head even while the aggregate review decision stays unchanged", () => {
    const change: PullRequestObservation = { ...healthy, review: "changes-requested", changeRequests: ["first"] };
    const first = observeFollow(null, change, 0);
    const acknowledged = { ...first, pending: [], status: { ...first.status, alertId: null, alertReason: null } };
    expect(observeFollow(acknowledged, change, 1).status.alertId).toBeNull();
    const next = observeFollow(acknowledged, { ...change, changeRequests: ["first", "second"] }, 2);
    expect(next.status.alertReason).toBe("Changes requested");
    expect(next.status.alertId).not.toEqual(first.status.alertId);
  });

  it("caps exponential backoff and never carries an old pass into an error or terminal status", () => {
    let current = observeFollow(null, healthy, 0);
    expect(nextPollAt(current, 0)).toBe(FOLLOW_INTERVAL_MS);
    for (let i = 1; i < 12; i++) {
      current = failedFollow(current, "rate-limited");
      expect(current.status).toMatchObject({ required: "unknown", review: "unknown", alertId: null, lastSuccessfulAt: new Date(0).toISOString() });
      expect(nextPollAt(current, 0)).toBe(Math.min(30 * 60_000, FOLLOW_INTERVAL_MS * 2 ** i));
    }
    const restored = observeFollow(current, healthy, 1);
    expect(nextPollAt(restored, 1)).toBe(1 + FOLLOW_INTERVAL_MS);
    for (const state of ["closed", "merged"] as const) {
      const terminal = observeFollow(restored, { ...failure, state }, 2);
      expect(terminal.status).toMatchObject({ alertId: null, required: "unknown", state });
      expect(nextPollAt(terminal, 2)).toBeNull();
    }
  });

  it("migrates existing chat data in place and leaves old chats unlinked", () => {
    const db = new Database(":memory:");
    try {
      migrateRuntimeDatabase(db, PULL_REQUEST_FOLLOWS_SCHEMA_VERSION - 1);
      db.exec(`
        INSERT INTO projects(id,name,path,color,status,created_at,updated_at)
        VALUES ('project','Project','/workspace','#abc','ready','2026-01-01','2026-01-01');
        INSERT INTO conversations(id,project_id,title,created_at,updated_at)
        VALUES ('chat','project','Existing work','2026-01-01','2026-01-01');
      `);
      const old = db.prepare("SELECT * FROM conversations WHERE id = 'chat'").get();
      migrateRuntimeDatabase(db, PULL_REQUEST_FOLLOWS_SCHEMA_VERSION);
      expect(db.prepare("SELECT * FROM conversations WHERE id = 'chat'").get()).toEqual(old);
      expect(db.prepare("SELECT * FROM pull_request_follows").all()).toEqual([]);
      expect(db.pragma("foreign_key_check")).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe("privileged pull request follow scheduler", () => {
  let directory: string;
  let databasePath: string;
  let store: RuntimeStore;
  let project: string;
  let lifetime: AbortController;
  const read = vi.fn<typeof readFollowedPullRequest>();
  const publish = vi.fn<(conversationId: string) => void>();

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "inertia-pr-follow-"));
    databasePath = join(directory, "inertia.sqlite");
    store = new RuntimeStore(databasePath, directory, { recoverInterruptedRuns: false });
    project = store.createProject("Widgets", directory).id;
    lifetime = new AbortController();
    read.mockReset().mockResolvedValue(healthy);
    publish.mockReset();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    lifetime.abort();
    vi.useRealTimers();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  function scheduler(): PullRequestFollows {
    return new PullRequestFollows({
      cwd: directory, repository: store.pullRequestFollows, signal: lifetime.signal, read, publish,
      track: async (operation) => await operation(),
    });
  }

  function link(value = healthy, pr = identity) {
    const chat = store.createConversation(project, "Review changes", { activate: false });
    const now = Date.now() - FOLLOW_INTERVAL_MS;
    const data = observeFollow(observeFollow(null, healthy, now, "nested/repo"), value, now);
    expect(store.pullRequestFollows.link(project, chat.id, pr, data, Date.now() - FOLLOW_INTERVAL_MS)).toBe(true);
    return store.pullRequestFollows.get(chat.id)!;
  }

  it("isolates projected snapshots and refreshes the same chat after acknowledgement, unlink and relink", () => {
    const original = link(failure);
    const view = () => store.conversationShell(original.conversationId)?.pullRequestFollow;
    const snapshot = view()!;
    snapshot.checkProblems[0]!.name = "Edited outside the store";
    snapshot.alertReason = null;
    expect(view()).toEqual(original.view);
    const subscriptions = store.pullRequestFollows;
    expect(subscriptions.acknowledge(original.conversationId, original.linkId, original.view.alertId!)).toBe(true);
    expect(view()?.alertId).toBeNull();
    expect(subscriptions.unlink(original.conversationId, original.linkId)).toBe(true);
    expect(view()).toBeUndefined();
    const target = { ...identity, number: 42 };
    expect(subscriptions.link(project, original.conversationId, target, original.data, Date.now())).toBe(true);
    expect(view()).toMatchObject({ number: 42, alertId: original.view.alertId });
    expect(view()?.linkId).not.toBe(original.linkId);
    store.archiveConversation(original.conversationId, true);
    expect(view()).toBeUndefined();
  });

  it("restores shared reads on startup and persists acknowledgements independently for each chat", async () => {
    const a = link();
    const b = link(healthy, { ...identity, repository: "ACME/widgets" });
    expect(store.pullRequestFollows.link(project, a.conversationId, { ...identity, number: 2 }, a.data, 0)).toBe(false);
    store.close();
    store = new RuntimeStore(databasePath, directory, { recoverInterruptedRuns: false });
    const follows = scheduler();
    read.mockResolvedValue(failure);
    follows.start();
    follows.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls.flat().sort()).toEqual([a.conversationId, b.conversationId].sort());
    const current = store.pullRequestFollows.get(a.conversationId)!;
    expect(current.view).toMatchObject({ ...identity, repositoryPath: "nested/repo", alertReason: "Failed · merge-ready" });
    expect(store.conversationShell(a.conversationId)?.pullRequestFollow).toEqual(current.view);
    expect(store.shellSnapshot().conversations.find(({ id }) => id === a.conversationId)?.pullRequestFollow).toEqual(current.view);
    const event = { type: "conversation.shell.updated", conversation: store.conversationShell(a.conversationId), runs: [] };
    expect(serverEventSchema.safeParse(event).success).toBe(true);
    expect(serverEventSchema.safeParse({ ...event, conversation: {
      ...event.conversation, pullRequestFollow: { ...current.view, repository: "../wrong" },
    } }).success).toBe(false);
    expect(store.pullRequestFollows.acknowledge(a.conversationId, a.linkId, randomUUID())).toBe(false);
    expect(store.pullRequestFollows.acknowledge(a.conversationId, a.linkId, current.view.alertId!)).toBe(true);
    await vi.advanceTimersByTimeAsync(FOLLOW_INTERVAL_MS);
    expect(read).toHaveBeenCalledTimes(2);
    expect(store.pullRequestFollows.get(a.conversationId)?.view.alertId).toBeNull();
    expect(store.pullRequestFollows.get(b.conversationId)?.view.alertId).toBeTruthy();
    lifetime.abort();
    store.close();
    store = new RuntimeStore(databasePath, directory, { recoverInterruptedRuns: false });
    expect(store.pullRequestFollows.get(a.conversationId)?.view.alertReason).toBeNull();
    expect(store.pullRequestFollows.get(b.conversationId)?.view.alertReason).toBe("Failed · merge-ready");
  });

  it("merges manual and scheduled reads, rejects stale notifications, and publishes invalidation before reading checks", async () => {
    const old = link(failure);
    const follows = scheduler();
    read.mockImplementation(async (_pr, { onHead }) => {
      onHead({ ...healthy, head: nextHead });
      expect(store.pullRequestFollows.get(old.conversationId)?.view).toMatchObject({
        head: nextHead, required: "unknown", alertId: null, problem: "head-changed",
      });
      return { ...failure, head: nextHead };
    });
    const first = follows.read(identity);
    const second = follows.read({ ...identity, repository: "Acme/Widgets" });
    expect(first).toBe(second);
    await first;
    expect(read).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(store.pullRequestFollows.acknowledge(old.conversationId, old.linkId, old.view.alertId!)).toBe(false);
    expect(store.pullRequestFollows.get(old.conversationId)?.view.alertId).not.toBe(old.view.alertId);
  });

  it("keeps acknowledgements and relinks made while a read is in flight", async () => {
    const a = link(failure);
    const b = link(failure);
    const follows = scheduler();
    read.mockImplementationOnce(async () => {
      const links = store.pullRequestFollows;
      expect(links.acknowledge(a.conversationId, a.linkId, a.view.alertId!)).toBe(true);
      follows.unlink(b);
      expect(links.link(project, b.conversationId, identity, observeFollow(null, healthy, 0), Date.now())).toBe(true);
      return failure;
    });
    await follows.read(identity);
    expect(store.pullRequestFollows.get(a.conversationId)?.view.alertId).toBeNull();
    expect(store.pullRequestFollows.get(b.conversationId)?.view.required).toBe("passed");
    expect(store.pullRequestFollows.get(b.conversationId)?.linkId).not.toBe(b.linkId);
  });

  it("backs off privately when signed out and stops polling merged and closed PRs", async () => {
    const a = link();
    const b = link(healthy, { ...identity, number: 3 });
    read.mockRejectedValueOnce(new RestrictedCliError("failed", "do not persist this", undefined, "signed-out"))
      .mockResolvedValueOnce({ ...healthy, state: "merged" })
      .mockResolvedValueOnce({ ...healthy, state: "closed" });
    scheduler().start();
    await vi.advanceTimersByTimeAsync(0);
    const active = store.pullRequestFollows.get(b.conversationId)!;
    expect(active.view).toMatchObject({ problem: "signed-out", alertId: null, required: "unknown" });
    expect(JSON.stringify(active)).not.toContain("do not persist this");
    expect(store.pullRequestFollows.get(a.conversationId)?.view.state).toBe("merged");
    await vi.advanceTimersByTimeAsync(2 * FOLLOW_INTERVAL_MS - 1);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(store.pullRequestFollows.get(b.conversationId)?.view.state).toBe("closed");
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(read).toHaveBeenCalledTimes(3);
    expect(store.pullRequestFollows.nextDue()).toBeNull();
  });

  it("bounds background concurrency, stops on archive, and cancels the last unlinked read", async () => {
    const a = link();
    const b = link(healthy, { ...identity, number: 835 });
    const c = link(healthy, { ...identity, number: 836 });
    const follows = scheduler();
    read.mockImplementation(async (id, { signal, active }) => {
      if (id.number === a.identity.number) {
        follows.unlink(a);
        expect(signal.aborted).toBe(true);
      }
      if (id.number === b.identity.number) {
        store.archiveConversation(b.conversationId, true);
        expect(active()).toBe(false);
      }
      return failure;
    });
    follows.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(2);
    expect(store.pullRequestFollows.get(a.conversationId)).toBeNull();
    expect(store.pullRequestFollows.get(b.conversationId)).toBeNull();
    store.archiveConversation(b.conversationId, false);
    expect(store.pullRequestFollows.get(b.conversationId)).toBeNull();
    store.archiveConversation(c.conversationId, true);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(read).toHaveBeenCalledTimes(2);
    expect(publish).not.toHaveBeenCalled();
  });

  it("cannot revive a different GitHub object, follow an archived chat or persist before a verified read", async () => {
    const a = link();
    read.mockResolvedValueOnce({ ...failure, nodeId: "unrelated" });
    await scheduler().read(identity);
    expect(store.pullRequestFollows.get(a.conversationId)?.view).toMatchObject({
      alertId: null, required: "unknown", problem: "unavailable",
    });
    store.archiveConversation(a.conversationId, true);
    expect(store.pullRequestFollows.link(project, a.conversationId, identity, a.data, 0)).toBe(false);
    const command = {
      type: "git.pr.follow", requestId: randomUUID(), payload: {
        projectId: project, conversationId: a.conversationId, repositoryPath: ".", authorityRef: randomUUID(),
        action: "follow", expected: { ...identity, head },
      },
    };
    expect(clientCommandSchema.safeParse(command).success).toBe(true);
    for (const changes of [
      { repositoryPath: "../secret" }, { repositoryPath: "C:/elsewhere" }, { authorityRef: undefined },
      { expected: { ...identity, host: "github.example.com", head } }, { action: "merge" }, { url: "https://example.com" },
      { expected: { ...identity, head: "main" } }, { expected: { ...identity, repository: "../widgets", head } },
    ]) expect(clientCommandSchema.safeParse({ ...command, payload: { ...command.payload, ...changes } }).success).toBe(false);
  });
});
