import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import type { readFollowedPullRequest } from "../../src/server/git/github-pull-request-follow";
import { FOLLOW_INTERVAL_MS, observeFollow, type PullRequestObservation } from "../../src/server/git/pull-request-follow-state";
import { RestrictedCliError } from "../../src/server/restricted-cli-runner";
import { PullRequestFollows } from "../../src/server/runtime/pull-request-follows";
import type { PullRequestIdentity } from "../../src/shared/pull-request-follow";

const identity: PullRequestIdentity = { host: "github.com", repository: "acme/widgets", number: 1 };
const healthy: PullRequestObservation = {
  head: "a".repeat(40), nodeId: "PR_1", state: "open", baseBranch: "main",
  headBranch: "feature", headRepository: "acme/widgets", review: "approved",
  required: { state: "none", checks: [], detail: "" }, unresolved: [], conflict: false, problem: null,
};

function moved(head: string): PullRequestObservation {
  return {
    ...healthy, head: head.repeat(40), required: null, review: "unknown",
    unresolved: null, conflict: null, problem: "head-changed",
  };
}

describe("pull request follow scheduling", () => {
  let directory: string;
  let store: RuntimeStore;
  let project: string;
  let lifetime: AbortController;
  let follows: PullRequestFollows;
  const read = vi.fn<typeof readFollowedPullRequest>();
  const publish = vi.fn<(conversationId: string) => void>();
  const databaseAvailable = vi.fn<() => boolean>();
  const admitted = vi.fn<() => void>();
  const cleanupFailed = vi.fn<() => void>();

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "inertia-follow-scheduler-"));
    store = new RuntimeStore(join(directory, "test.sqlite"), directory, { recoverInterruptedRuns: false });
    project = store.createProject("Widgets", directory).id;
    lifetime = new AbortController();
    read.mockReset().mockResolvedValue(healthy);
    publish.mockReset();
    databaseAvailable.mockReset().mockReturnValue(true);
    admitted.mockReset();
    cleanupFailed.mockReset();
    follows = new PullRequestFollows({
      cwd: directory, repository: store.pullRequestFollows, signal: lifetime.signal,
      read, publish, cleanupFailed, databaseAvailable,
      track: async (operation) => { admitted(); return await operation(); },
    });
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    lifetime.abort();
    vi.useRealTimers();
    vi.restoreAllMocks();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  function link(number = 1, now = Date.now() - FOLLOW_INTERVAL_MS - 10 + number) {
    const chat = store.createConversation(project, "Changes", { activate: false });
    const data = observeFollow(null, healthy, now);
    expect(store.pullRequestFollows.link(project, chat.id, { ...identity, number }, data, now)).toBe(true);
    return store.pullRequestFollows.get(chat.id)!;
  }

  it("does not enter background admission or leave timers with no active follows", async () => {
    follows.start();
    follows.start();
    await vi.advanceTimersByTimeAsync(FOLLOW_INTERVAL_MS);
    expect(admitted).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    const future = link(1, Date.now());
    follows.reschedule();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(FOLLOW_INTERVAL_MS - 1);
    expect(admitted).not.toHaveBeenCalled();
    follows.unlink(future);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(read).not.toHaveBeenCalled();
  });

  it("skips a batch of unreadable rows and stops when the last readable row is removed", async () => {
    link(1);
    link(2);
    const target = link(3);
    const db = new Database(join(directory, "test.sqlite"));
    try {
      db.prepare("UPDATE pull_request_follows SET status_json = '{}' WHERE number = 1").run();
      db.prepare("UPDATE pull_request_follows SET repository = CAST(repository AS BLOB) WHERE number = 2").run();
    } finally {
      db.close();
    }
    follows.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(read.mock.calls.map(([pr]) => pr.number)).toEqual([3]);
    follows.unlink(target);
    await vi.advanceTimersByTimeAsync(FOLLOW_INTERVAL_MS);
    expect(admitted).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves a due read pending while database maintenance owns the store", async () => {
    const target = link();
    const nextDue = vi.spyOn(store.pullRequestFollows, "nextDue");
    const update = vi.spyOn(store.pullRequestFollows, "update");
    databaseAvailable.mockReturnValue(false);
    follows.start();
    expect(nextDue).not.toHaveBeenCalled();
    expect(admitted).not.toHaveBeenCalled();
    databaseAvailable.mockReturnValue(true);
    read.mockImplementationOnce(async () => {
      databaseAvailable.mockReturnValue(false);
      return healthy;
    });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(read).toHaveBeenCalledOnce();
    expect(update).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    databaseAvailable.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(read).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledWith(target.conversationId);
  });

  it("cancels the owned read when a chat is archived during a sweep", async () => {
    const target = link();
    read.mockImplementationOnce(async (_identity, { signal }) => {
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      return healthy;
    });
    follows.start();
    await vi.advanceTimersByTimeAsync(0);
    store.archiveConversation(target.conversationId, true);
    follows.reschedule();
    expect(read.mock.calls[0][1].signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(publish).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["link", "subscription"])("releases the last owner when the %s leaves first", async (first) => {
    const target = link();
    const owner = new AbortController();
    read.mockImplementationOnce(async (_identity, { signal }) => {
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      return healthy;
    });
    const background = follows.read(identity);
    const linking = follows.read({ ...identity, repository: "ACME/Widgets" }, {
      action: "follow", signal: owner.signal, deadlineAt: Date.now() + 5000,
    });
    const results = Promise.allSettled([background, linking]);
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledOnce();
    const { signal, active } = read.mock.calls[0][1];
    if (first === "link") owner.abort();
    else follows.unlink(target);
    expect(active()).toBe(true);
    expect(signal.aborted).toBe(false);
    if (first === "link") follows.unlink(target);
    else owner.abort();
    expect(signal.aborted).toBe(true);
    expect((await results).map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(publish).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("expires the original link caller independently of a later background owner", async () => {
    const target = link();
    let finish!: () => void;
    read.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return healthy;
    });
    const pending = follows.read(identity, {
      action: "follow", signal: new AbortController().signal, deadlineAt: Date.now() + 25,
    });
    const expired = expect(pending).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(0);
    expect(read.mock.calls[0][1].deadlineAt).toBe(Date.now() + 25);
    const background = follows.read(identity);
    expect(read.mock.calls[0][1].deadlineAt).toBe(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(25);
    await expired;
    expect(read.mock.calls[0][1].signal.aborted).toBe(false);
    expect(read.mock.calls[0][1].active()).toBe(true);
    finish();
    await expect(background).resolves.toEqual(healthy);
    expect(publish).toHaveBeenCalledWith(target.conversationId);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("bounds competing manual and scheduled reads together and keeps same-PR reads shared", async () => {
    const a = link(1);
    link(2);
    const c = link(3);
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    read.mockImplementation(async () => { await pending; return healthy; });
    const manual = follows.read(a.identity, {
      action: "refresh", subscription: a, signal: lifetime.signal, deadlineAt: Date.now() + 10_000,
    });
    follows.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(2);
    await expect(follows.read(c.identity)).rejects.toThrow(/shortly/u);
    finish();
    await manual;
    await vi.advanceTimersByTimeAsync(1000);
    expect(read.mock.calls.map(([pr]) => pr.number)).toEqual([1, 2, 3]);
  });

  it.each(["signed-out", "rate-limited"] as const)("pauses the host after %s until a user retry succeeds", async (problem) => {
    const a = link(1);
    link(2);
    link(3);
    read.mockImplementationOnce(async () => {
      if (problem === "signed-out") throw new RestrictedCliError("failed", "private diagnostics", undefined, problem);
      return { ...healthy, required: null, problem };
    });
    follows.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(2);
    const failed = store.pullRequestFollows.get(a.conversationId)!;
    expect(failed.view.problem).toBe(problem);
    expect(JSON.stringify(failed)).not.toContain("private diagnostics");
    follows.reschedule();
    await vi.advanceTimersByTimeAsync(FOLLOW_INTERVAL_MS - 1);
    expect(admitted).toHaveBeenCalledOnce();
    await follows.read(a.identity, {
      action: "refresh", subscription: failed, signal: lifetime.signal, deadlineAt: Date.now() + 5000,
    });
    follows.reschedule();
    await vi.advanceTimersByTimeAsync(1000);
    expect(read.mock.calls.map(([pr]) => pr.number)).toContain(3);
    expect(store.pullRequestFollows.get(a.conversationId)?.view.problem).toBeNull();
  });

  it("backs off a batch of auth failures once and resumes autonomous checks after the cooldown", async () => {
    link(1);
    link(2);
    link(3);
    const failure = new RestrictedCliError("failed", "private diagnostics", undefined, "signed-out");
    read.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);
    follows.start();
    await vi.advanceTimersByTimeAsync(2 * FOLLOW_INTERVAL_MS - 1);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(4);
    expect(read.mock.calls[2][0].number).toBe(3);
  });

  it.each([false, true])("retries a double head movement after ten seconds with early second notification %s", async (early) => {
    const target = link();
    const first = moved("b");
    const second = moved("c");
    read.mockImplementationOnce(async (_identity, { onHead }) => {
      onHead(first);
      onHead({ ...first });
      if (early) {
        onHead(second);
        onHead({ ...second });
      }
      return second;
    }).mockResolvedValueOnce({ ...healthy, head: second.head });
    follows.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(store.pullRequestFollows.get(target.conversationId)?.view).toMatchObject({
      head: second.head, problem: "head-changed", nextPollAt: new Date(Date.now() + 10_000).toISOString(),
    });
    await vi.advanceTimersByTimeAsync(9999);
    expect(read).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(2);
    expect(store.pullRequestFollows.get(target.conversationId)?.view.problem).toBeNull();
  });

  it("discards a late successful result and clears the read timer after timeout", async () => {
    const target = link();
    read.mockImplementationOnce(async (_identity, { signal }) => {
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      return { ...healthy, state: "merged" };
    });
    const result = expect(follows.read(identity)).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(60_000);
    await result;
    expect(store.pullRequestFollows.get(target.conversationId)?.view).toMatchObject({
      state: "open", problem: "unavailable", required: "unknown",
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports failed process cleanup even after shutdown, without persisting or publishing a late failure", async () => {
    const target = link();
    const failure = new RestrictedCliError("cleanup", "private diagnostics");
    read.mockImplementationOnce(async (_identity, { signal }) => {
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      throw failure;
    });
    follows.start();
    await vi.advanceTimersByTimeAsync(0);
    lifetime.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(cleanupFailed).toHaveBeenCalledOnce();
    expect(publish).not.toHaveBeenCalled();
    expect(store.pullRequestFollows.get(target.conversationId)).toEqual(target);
    expect(vi.getTimerCount()).toBe(0);
  });
});
