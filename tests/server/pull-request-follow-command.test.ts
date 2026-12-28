import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";

import { RuntimeStore } from "../../src/server/database";
import * as github from "../../src/server/git/github-pull-request-follow";
import { FOLLOW_INTERVAL_MS, observeFollow, type PullRequestObservation } from "../../src/server/git/pull-request-follow-state";
import { RestrictedCliError } from "../../src/server/restricted-cli-runner";
import { publicRuntimeError, userCorrectableRuntimeError } from "../../src/server/runtime-errors";
import { handlePullRequestFollowCommand } from "../../src/server/runtime/commands/pull-request-follow-command";
import { PullRequestFollows } from "../../src/server/runtime/pull-request-follows";
import type { PullRequestIdentity } from "../../src/shared/pull-request-follow";
import { GIT_READ_OPERATION_TIMEOUT_MS } from "../../src/shared/runtime-command-timeouts";

type Context = Parameters<typeof handlePullRequestFollowCommand<string>>[0];
const identity: PullRequestIdentity = { host: "github.com", repository: "acme/widgets", number: 42 };
const healthy: PullRequestObservation = {
  head: "a".repeat(40), nodeId: "PR_42", state: "open", baseBranch: "main", headBranch: "feature",
  headRepository: "acme/widgets", required: { state: "passed", detail: "", checks: [] },
  review: "approved", unresolved: [], conflict: false, problem: null,
};

function client(): WebSocket {
  return Object.assign(new EventEmitter(), { readyState: WebSocket.OPEN }) as unknown as WebSocket;
}

describe("pull request follow command ownership", () => {
  let directory: string;
  let store: RuntimeStore;
  let projectId: string;
  let conversationId: string;
  let lifetime: AbortController;
  let socket: WebSocket;
  let follows: PullRequestFollows;
  const resolveRepository = vi.fn<Context["resolveRepository"]>();
  const workspacePath = vi.fn<Context["dependencies"]["workspacePath"]>();
  const read = vi.fn<typeof github.readFollowedPullRequest>();
  const publish = vi.fn<(id: string) => void>();
  const cleanupFailed = vi.fn<() => void>();

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "inertia-follow-command-"));
    store = new RuntimeStore(join(directory, "test.sqlite"), directory, { recoverInterruptedRuns: false });
    projectId = store.createProject("Widgets", directory).id;
    conversationId = store.createConversation(projectId, "Review", { activate: false }).id;
    socket = client();
    lifetime = new AbortController();
    resolveRepository.mockReset().mockResolvedValue(directory);
    workspacePath.mockReset().mockReturnValue(directory);
    read.mockReset().mockResolvedValue(healthy);
    publish.mockReset();
    cleanupFailed.mockReset();
    vi.spyOn(github, "verifyPullRequestToFollow").mockImplementation(async (_root, _expected, _options, poll) =>
      ({ identity, observation: await poll(identity) }));
    follows = new PullRequestFollows({
      cwd: directory, repository: store.pullRequestFollows, signal: lifetime.signal,
      read, publish, cleanupFailed, track: async (operation) => await operation(),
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

  function run(payload: Context["command"]["payload"], owner = socket) {
    return handlePullRequestFollowCommand<string>({
      socket: owner, command: { type: "git.pr.follow", requestId: randomUUID(), payload },
      dependencies: { store, workspacePath, pullRequestFollows: follows }, resolveRepository,
      runVerified: async (repository, operation) => await operation(repository),
    });
  }

  function follow(chat = conversationId, owner = socket) {
    return run({
      action: "follow", projectId, conversationId: chat, repositoryPath: ".", authorityRef: randomUUID(),
      expected: { ...identity, head: healthy.head },
    }, owner);
  }

  function link(chat = conversationId) {
    const now = Date.now();
    expect(store.pullRequestFollows.link(projectId, chat, identity, observeFollow(null, healthy, now), now)).toBe(true);
    return store.pullRequestFollows.get(chat)!;
  }

  function refresh(linkId: string, owner = socket) {
    return run({ action: "refresh", projectId, conversationId, linkId }, owner);
  }

  it("explains the active PR limit and still allows a chat to share an existing follow", async () => {
    const now = Date.now();
    const data = observeFollow(null, healthy, now);
    for (let number = 1; number <= 24; number++) {
      const chat = store.createConversation(projectId, "Existing", { activate: false });
      expect(store.pullRequestFollows.link(projectId, chat.id, { ...identity, number }, data, now)).toBe(true);
    }
    const error = await follow().catch((reason: unknown) => reason);
    expect(userCorrectableRuntimeError(error)).toBe(true);
    expect(publicRuntimeError(error)).toMatch(/24 different open pull requests/u);
    expect(store.pullRequestFollows.get(conversationId)).toBeNull();
    const shared = { ...identity, number: 1 };
    vi.mocked(github.verifyPullRequestToFollow).mockResolvedValueOnce({ identity: shared, observation: healthy });
    await expect(run({
      action: "follow", projectId, conversationId, repositoryPath: ".", authorityRef: randomUUID(),
      expected: { ...shared, head: healthy.head },
    })).resolves.toBe("mutation");
    expect(store.pullRequestFollows.get(conversationId)?.identity).toEqual(shared);
  });

  it("cancels a stalled authority lookup on disconnect and drops its socket listener", async () => {
    resolveRepository.mockImplementationOnce(async () => await new Promise<string>(() => undefined));
    const pending = follow();
    socket.emit("close");
    await expect(pending).rejects.toMatchObject({ code: "timeout" });
    expect(resolveRepository.mock.calls[0][2].signal.aborted).toBe(true);
    expect(github.verifyPullRequestToFollow).not.toHaveBeenCalled();
    expect(socket.listenerCount("close")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(store.pullRequestFollows.get(conversationId)).toBeNull();
  });

  it("does not start a poll when the command budget expires during checkout verification", async () => {
    vi.mocked(github.verifyPullRequestToFollow).mockImplementationOnce(async (_root, _expected, options, poll) => {
      vi.setSystemTime(options.deadlineAt);
      return { identity, observation: await poll(identity) };
    });
    await expect(follow()).rejects.toMatchObject({ code: "timeout" });
    expect(read).not.toHaveBeenCalled();
    expect(store.pullRequestFollows.get(conversationId)).toBeNull();
  });

  it("passes the remaining command budget into the poll and waits through failed cleanup", async () => {
    const deadlineAt = Date.now() + GIT_READ_OPERATION_TIMEOUT_MS;
    const failure = new RestrictedCliError("cleanup", "private diagnostics");
    let release!: () => void;
    const cleanup = new Promise<void>((resolve) => { release = resolve; });
    resolveRepository.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, GIT_READ_OPERATION_TIMEOUT_MS - 25));
      return directory;
    });
    read.mockImplementationOnce(async (_identity, { signal }) => {
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      await cleanup;
      throw failure;
    });
    const settled = vi.fn();
    const pending = follow();
    void pending.then(settled, settled);
    await vi.advanceTimersByTimeAsync(GIT_READ_OPERATION_TIMEOUT_MS - 1);
    const options = read.mock.calls[0][1];
    expect(options.deadlineAt).toBe(deadlineAt);
    expect(options.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(options.signal.aborted).toBe(true);
    expect(settled).not.toHaveBeenCalled();
    release();
    await expect(pending).rejects.toBe(failure);
    expect(cleanupFailed).toHaveBeenCalledOnce();
    expect(userCorrectableRuntimeError(failure)).toBe(false);
    expect(publicRuntimeError(failure)).not.toContain("private diagnostics");
    expect(store.pullRequestFollows.get(conversationId)).toBeNull();
    expect(socket.listenerCount("close")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports a cleanup failure from checkout verification even before polling", async () => {
    const failure = new RestrictedCliError("cleanup", "private diagnostics");
    vi.mocked(github.verifyPullRequestToFollow).mockRejectedValueOnce(failure);
    await expect(follow()).rejects.toBe(failure);
    expect(cleanupFailed).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();
    expect(store.pullRequestFollows.get(conversationId)).toBeNull();
  });

  it("bounds GitHub association lookups and transfers their slots to a shared poll", async () => {
    const other = store.createConversation(projectId, "Other", { activate: false }).id;
    const third = store.createConversation(projectId, "Third", { activate: false }).id;
    let finish!: () => void;
    const association = new Promise<void>((resolve) => { finish = resolve; });
    vi.mocked(github.verifyPullRequestToFollow).mockImplementation(async (_root, _expected, _options, poll) => {
      await association;
      return { identity, observation: await poll(identity) };
    });
    const first = follow();
    const second = follow(other, client());
    await vi.advanceTimersByTimeAsync(0);
    await expect(follow(third, client())).rejects.toThrow(/shortly/u);
    expect(github.verifyPullRequestToFollow).toHaveBeenCalledTimes(2);
    expect(read).not.toHaveBeenCalled();
    finish();
    await expect(Promise.all([first, second])).resolves.toEqual(["mutation", "mutation"]);
    expect(read).toHaveBeenCalledOnce();
    await expect(follow(third)).resolves.toBe("mutation");
  });

  it("does not commit or update a different chat when a link-only read is cancelled", async () => {
    const other = link(store.createConversation(projectId, "Existing", { activate: false }).id);
    read.mockImplementationOnce(async (_identity, { signal, onHead }) => {
      onHead({ ...healthy, head: "b".repeat(40) });
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      return healthy;
    });
    const pending = follow();
    await vi.advanceTimersByTimeAsync(0);
    expect(publish).not.toHaveBeenCalled();
    socket.emit("close");
    expect(read.mock.calls[0][1].signal.aborted).toBe(true);
    await expect(pending).rejects.toMatchObject({ code: "timeout" });
    expect(store.pullRequestFollows.get(conversationId)).toBeNull();
    expect(store.pullRequestFollows.get(other.conversationId)).toEqual(other);
    expect(publish).not.toHaveBeenCalled();
  });

  it("detaches a disconnected link caller without cancelling another verified caller", async () => {
    const other = store.createConversation(projectId, "Other", { activate: false }).id;
    const second = client();
    let finish!: () => void;
    read.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return healthy;
    });
    const a = follow();
    const b = follow(other, second);
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledOnce();
    socket.emit("close");
    await expect(a).rejects.toMatchObject({ code: "timeout" });
    expect(read.mock.calls[0][1].signal.aborted).toBe(false);
    finish();
    await expect(b).resolves.toBe("mutation");
    expect(store.pullRequestFollows.get(conversationId)).toBeNull();
    expect(store.pullRequestFollows.get(other)?.view.head).toBe(healthy.head);
    expect(second.listenerCount("close")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["workspace", "archive", "shutdown", "expiry"] as const)("checks for %s again before persisting a verified link", async (change) => {
    vi.mocked(github.verifyPullRequestToFollow).mockImplementationOnce(async () => {
      if (change === "workspace") workspacePath.mockReturnValue(join(directory, "moved"));
      if (change === "archive") store.archiveConversation(conversationId, true);
      if (change === "shutdown") lifetime.abort();
      if (change === "expiry") vi.setSystemTime(Date.now() + GIT_READ_OPERATION_TIMEOUT_MS);
      return { identity, observation: healthy };
    });
    await expect(follow()).rejects.toThrow();
    expect(store.pullRequestFollows.get(conversationId)).toBeNull();
    expect(publish).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["signed-out", "rate-limited", "unavailable"] as const)("rejects %s evidence for both acquisition and explicit refresh", async (problem) => {
    read.mockResolvedValue({ ...healthy, required: null, problem });
    await expect(follow()).rejects.toThrow(/GitHub CLI/u);
    expect(store.pullRequestFollows.get(conversationId)).toBeNull();
    const existing = link();
    await expect(refresh(existing.linkId)).rejects.toThrow(/GitHub CLI/u);
    expect(store.pullRequestFollows.get(conversationId)?.view).toMatchObject({
      problem, required: "unknown", lastSuccessfulAt: existing.view.lastSuccessfulAt,
    });
    expect(publish).toHaveBeenCalledOnce();
  });

  it("distinguishes incomplete evidence from an outage and keeps the normal retry cadence", async () => {
    read.mockResolvedValue({ ...healthy, required: { state: "unknown", checks: [], detail: "" }, problem: "incomplete" });
    await expect(follow()).resolves.toBe("mutation");
    const initial = store.pullRequestFollows.get(conversationId)!;
    await expect(refresh(initial.linkId)).rejects.toThrow(/incomplete/u);
    expect(store.pullRequestFollows.get(conversationId)?.view.nextPollAt).toBe(new Date(Date.now() + FOLLOW_INTERVAL_MS).toISOString());
  });

  it("rejects a refresh if the persisted PR identity no longer matches GitHub", async () => {
    const existing = link();
    read.mockResolvedValueOnce({ ...healthy, nodeId: "other" });
    await expect(refresh(existing.linkId)).rejects.toThrow(/GitHub CLI/u);
    expect(store.pullRequestFollows.get(conversationId)?.view.problem).toBe("unavailable");
  });

  it("does not confirm a refresh against an earlier link to the same PR", async () => {
    const old = link();
    const other = link(store.createConversation(projectId, "Other", { activate: false }).id);
    let finish!: () => void;
    read.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return { ...healthy, conflict: true };
    });
    const background = follows.read(identity);
    await vi.advanceTimersByTimeAsync(0);
    follows.unlink(old);
    const replacement = link();
    await expect(refresh(replacement.linkId)).rejects.toThrow(/relinked/u);
    finish();
    await background;
    expect(store.pullRequestFollows.get(conversationId)).toEqual(replacement);
    expect(store.pullRequestFollows.get(other.conversationId)?.view.conflict).toBe(true);
  });

  it("preserves timeout classification and omits private CLI text", async () => {
    const existing = link();
    read.mockRejectedValueOnce(new RestrictedCliError("timeout", "private diagnostics"));
    const error = await refresh(existing.linkId).catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: "timeout" });
    expect(publicRuntimeError(error)).not.toContain("private diagnostics");
    expect(cleanupFailed).not.toHaveBeenCalled();
  });

  it("reports one cleanup failure shared by simultaneous refresh commands", async () => {
    const existing = link();
    const failure = new RestrictedCliError("cleanup", "private diagnostics");
    read.mockRejectedValueOnce(failure);
    const result = await Promise.allSettled([refresh(existing.linkId), refresh(existing.linkId, client())]);
    expect(result).toEqual([{ status: "rejected", reason: failure }, { status: "rejected", reason: failure }]);
    expect(read).toHaveBeenCalledOnce();
    expect(cleanupFailed).toHaveBeenCalledOnce();
    expect(publish).not.toHaveBeenCalled();
    expect(store.pullRequestFollows.get(conversationId)).toEqual(existing);
  });

  it("cancels an explicit refresh without recording an access failure or a late result", async () => {
    const existing = link();
    read.mockImplementationOnce(async (_identity, { signal }) => {
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      return { ...healthy, state: "closed" };
    });
    const pending = refresh(existing.linkId);
    await vi.advanceTimersByTimeAsync(0);
    socket.emit("close");
    await expect(pending).rejects.toMatchObject({ code: "timeout" });
    expect(read.mock.calls[0][1].signal.aborted).toBe(true);
    expect(store.pullRequestFollows.get(conversationId)).toEqual(existing);
    expect(publish).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
