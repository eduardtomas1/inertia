import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createCheckpoint } from "../../src/server/checkpoints";
import { RuntimeStore } from "../../src/server/database";
import {
  LIVE_TURN_DIFF_REUSE_MS,
  LIVE_TURN_DIFF_TIMEOUT_MS,
  TurnGitArtifactManager,
} from "../../src/server/turn-git-artifacts";
import { removePortableFixture } from "../helpers/portable-provider-fixture";

const roots: string[] = [];

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    windowsHide: true,
  }).trim();
}

function workspace(): {
  root: string;
  data: string;
  repository: string;
  store: RuntimeStore;
  conversationId: string;
} {
  const root = mkdtempSync(join(tmpdir(), "inertia-turn-artifacts-"));
  const data = join(root, "data");
  const repository = join(root, "repository");
  mkdirSync(data);
  mkdirSync(repository);
  git(repository, ["init"]);
  writeFileSync(join(repository, "tracked.txt"), "before\n");
  git(repository, ["add", "tracked.txt"]);
  git(repository, [
    "-c",
    "user.name=Inertia Test",
    "-c",
    "user.email=test@inertia.local",
    "commit",
    "-m",
    "Initial",
  ]);
  const store = new RuntimeStore(join(data, "inertia.sqlite"), repository);
  const project = store.createProject("Artifact test", repository);
  const conversation = store.createConversation(project.id, "Artifact chat");
  roots.push(root);
  return { root, data, repository, store, conversationId: conversation.id };
}

function beginTurn(store: RuntimeStore, conversationId: string, id: string) {
  return store.beginAgentTurn({
    id,
    conversationId,
    runId: `run-${id}`,
    content: `Request ${id}`,
    providerId: "codex",
    harnessId: "codex-app-server",
    backendProfileId: "codex",
    model: "gpt-test",
    reasoningEffort: "high",
    interactionMode: "build",
    accessMode: "supervised",
    configurationRevision: 0,
    association: "authoritative",
  }).turn;
}

async function checkpointFor(
  store: RuntimeStore,
  repository: string,
  data: string,
  conversationId: string,
  turnIndex: number,
) {
  const captured = await createCheckpoint(
    repository,
    join(data, "checkpoint-indexes"),
    conversationId,
  );
  return store.addCheckpoint({
    conversationId,
    ref: captured.ref,
    label: `Before turn ${turnIndex}`,
    turnIndex,
    filesChanged: 0,
    insertions: 0,
    deletions: 0,
  });
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map(removePortableFixture));
});

describe("turn Git artifacts", () => {
  it("persists exact historical metadata and a content-addressed patch across restart", async () => {
    const runtime = workspace();
    const turn = beginTurn(runtime.store, runtime.conversationId, "turn-one");
    const checkpoint = await checkpointFor(
      runtime.store,
      runtime.repository,
      runtime.data,
      runtime.conversationId,
      1,
    );
    runtime.store.associateCheckpointWithTurn(
      checkpoint.id,
      runtime.conversationId,
      turn.runId,
      turn.id,
    );
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);
    await manager.captureBefore({ turn, checkpointId: checkpoint.id });

    writeFileSync(join(runtime.repository, "tracked.txt"), "before\nafter\n");
    writeFileSync(join(runtime.repository, "new-file.ts"), "export const answer = 42;\n");
    const answer = runtime.store.createMessage(
      runtime.conversationId,
      "Done.",
      "assistant",
      [],
      turn.id,
    );
    await manager.captureAfter({
      turn,
      checkpointId: checkpoint.id,
      terminalAssistantMessageId: answer.id,
    });
    runtime.store.settleAgentTurn(turn.id, {
      status: "completed",
      terminalAssistantMessageId: answer.id,
      checkpointId: checkpoint.id,
    });

    const artifact = runtime.store.turnGitArtifact(turn.id);
    expect(artifact).toMatchObject({
      turnId: turn.id,
      runId: turn.runId,
      beforeCheckpointId: checkpoint.id,
      status: "ready",
      completeness: "complete",
      patchState: "available",
      terminalAssistantMessageId: answer.id,
      insertions: 2,
      deletions: 0,
    });
    expect(artifact?.repositoryIdentity).toMatch(/^[0-9a-f]{64}$/u);
    expect(artifact?.worktreeIdentity).toMatch(/^[0-9a-f]{64}$/u);
    expect(artifact?.branch).toBe(
      git(runtime.repository, ["branch", "--show-current"]),
    );
    expect(artifact?.beforeFingerprint).toMatch(/^[0-9a-f]{64}$/u);
    expect(artifact?.afterFingerprint).toMatch(/^[0-9a-f]{64}$/u);
    expect(artifact?.files.map(({ path }) => path)).toEqual([
      "new-file.ts",
      "tracked.txt",
    ]);
    expect(runtime.store.snapshot().turnGitArtifacts).toHaveLength(1);
    runtime.store.close();

    const reopened = new RuntimeStore(
      join(runtime.data, "inertia.sqlite"),
      runtime.repository,
    );
    const reopenedManager = new TurnGitArtifactManager(reopened, runtime.data);
    const diff = await reopenedManager.turnDiff(turn.id, "tracked.txt");
    expect(diff.title).toContain("turn-one");
    expect(diff.patch).toContain("+after");
    expect(diff.patch).toContain("new-file.ts");
    reopened.close();
  });

  it("compares two turn-owned post snapshots without reading current workspace changes", async () => {
    const runtime = workspace();
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);

    const first = beginTurn(runtime.store, runtime.conversationId, "turn-first");
    const firstCheckpoint = await checkpointFor(
      runtime.store,
      runtime.repository,
      runtime.data,
      runtime.conversationId,
      1,
    );
    runtime.store.associateCheckpointWithTurn(
      firstCheckpoint.id,
      runtime.conversationId,
      first.runId,
      first.id,
    );
    await manager.captureBefore({ turn: first, checkpointId: firstCheckpoint.id });
    writeFileSync(join(runtime.repository, "tracked.txt"), "first\n");
    await manager.captureAfter({ turn: first, checkpointId: firstCheckpoint.id });
    runtime.store.settleAgentTurn(first.id, {
      status: "completed",
      checkpointId: firstCheckpoint.id,
    });

    const second = beginTurn(runtime.store, runtime.conversationId, "turn-second");
    const secondCheckpoint = await checkpointFor(
      runtime.store,
      runtime.repository,
      runtime.data,
      runtime.conversationId,
      2,
    );
    runtime.store.associateCheckpointWithTurn(
      secondCheckpoint.id,
      runtime.conversationId,
      second.runId,
      second.id,
    );
    await manager.captureBefore({ turn: second, checkpointId: secondCheckpoint.id });
    writeFileSync(join(runtime.repository, "tracked.txt"), "second\n");
    await manager.captureAfter({ turn: second, checkpointId: secondCheckpoint.id });
    runtime.store.settleAgentTurn(second.id, {
      status: "completed",
      checkpointId: secondCheckpoint.id,
    });

    writeFileSync(join(runtime.repository, "tracked.txt"), "unrelated-current-state\n");
    const comparison = await manager.compare(first.id, second.id, "tracked.txt");
    expect(comparison.patch).toContain("-first");
    expect(comparison.patch).toContain("+second");
    expect(comparison.patch).not.toContain("unrelated-current-state");
    runtime.store.close();
  });

  it("recovers pending terminal captures after restart and reports non-repositories honestly", async () => {
    const runtime = workspace();
    const turn = beginTurn(runtime.store, runtime.conversationId, "turn-restart");
    const checkpoint = await checkpointFor(
      runtime.store,
      runtime.repository,
      runtime.data,
      runtime.conversationId,
      1,
    );
    runtime.store.associateCheckpointWithTurn(
      checkpoint.id,
      runtime.conversationId,
      turn.runId,
      turn.id,
    );
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);
    await manager.captureBefore({ turn, checkpointId: checkpoint.id });
    writeFileSync(join(runtime.repository, "tracked.txt"), "restart result\n");
    runtime.store.settleAgentTurn(turn.id, {
      status: "interrupted",
      checkpointId: checkpoint.id,
      terminalReason: "runtime-crash",
    });
    runtime.store.close();

    const reopened = new RuntimeStore(
      join(runtime.data, "inertia.sqlite"),
      runtime.repository,
    );
    const recovered = new TurnGitArtifactManager(reopened, runtime.data);
    const fullSnapshot = vi.spyOn(reopened, "snapshot");
    await recovered.reconcile();
    expect(fullSnapshot).not.toHaveBeenCalled();
    expect(reopened.turnGitArtifact(turn.id)).toMatchObject({
      status: "ready",
      completeness: "complete",
    });
    reopened.close();

    const plainRoot = mkdtempSync(join(tmpdir(), "inertia-turn-artifacts-plain-"));
    const data = join(plainRoot, "data");
    const plain = join(plainRoot, "plain");
    mkdirSync(data);
    mkdirSync(plain);
    roots.push(plainRoot);
    const store = new RuntimeStore(join(data, "inertia.sqlite"), plain);
    const project = store.createProject("Plain", plain);
    const conversation = store.createConversation(project.id, "No Git");
    const plainTurn = beginTurn(store, conversation.id, "turn-no-git");
    const plainManager = new TurnGitArtifactManager(store, data);
    await plainManager.captureBefore({ turn: plainTurn, checkpointId: null });
    expect(store.turnGitArtifact(plainTurn.id)).toMatchObject({
      status: "unavailable",
      completeness: "unavailable",
      repositoryIdentity: null,
      absenceReason: "not-repository",
      files: [],
    });
    store.close();
  });

  it("records every terminal turn missing an artifact with one prepared insert", async () => {
    const runtime = workspace();
    const checkpointed = beginTurn(runtime.store, runtime.conversationId, "turn-missing-checkpointed");
    const checkpoint = await checkpointFor(
      runtime.store,
      runtime.repository,
      runtime.data,
      runtime.conversationId,
      1,
    );
    runtime.store.associateCheckpointWithTurn(
      checkpoint.id,
      runtime.conversationId,
      checkpointed.runId,
      checkpointed.id,
    );
    runtime.store.settleAgentTurn(checkpointed.id, {
      status: "completed",
      checkpointId: checkpoint.id,
    });
    const turnIds = [checkpointed.id];
    for (let index = 0; index < 120; index += 1) {
      const turn = beginTurn(runtime.store, runtime.conversationId, `turn-missing-${index}`);
      runtime.store.settleAgentTurn(turn.id, { status: index % 2 ? "failed" : "completed" });
      turnIds.push(turn.id);
    }
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);
    const prepare = vi.spyOn(Database.prototype, "prepare");

    await expect(manager.reconcile()).resolves.toBe(true);

    expect(prepare.mock.calls.length).toBeLessThan(20);
    for (const turnId of turnIds) {
      const turn = runtime.store.agentTurn(turnId);
      expect(runtime.store.turnGitArtifactStorage(turnId)).toMatchObject({
        turnId,
        status: "unavailable",
        completeness: "unavailable",
        beforeCheckpointId: turn.checkpointId,
        failureReason: "No Git snapshot was taken before this turn.",
        createdAt: turn.completedAt ?? turn.updatedAt,
      });
    }
    expect(runtime.store.agentTurn(checkpointed.id).checkpointId).toBe(checkpoint.id);
    prepare.mockRestore();
    runtime.store.close();
  });

  it("bounds stalled finalization, deduplicates callers, and rejects late replacement", async () => {
    const runtime = workspace();
    const turn = beginTurn(runtime.store, runtime.conversationId, "turn-timeout");
    const checkpoint = await checkpointFor(
      runtime.store,
      runtime.repository,
      runtime.data,
      runtime.conversationId,
      1,
    );
    runtime.store.associateCheckpointWithTurn(
      checkpoint.id,
      runtime.conversationId,
      turn.runId,
      turn.id,
    );
    const manager = new TurnGitArtifactManager(
      runtime.store,
      runtime.data,
      () => new Date(),
      { finalizationTimeoutMs: 5 },
    );
    await manager.captureBefore({ turn, checkpointId: checkpoint.id });
    const answer = runtime.store.createMessage(
      runtime.conversationId,
      "The provider is already done.",
      "assistant",
      [],
      turn.id,
    );
    const terminal = runtime.store.settleAgentTurn(turn.id, {
      status: "completed",
      terminalAssistantMessageId: answer.id,
      checkpointId: checkpoint.id,
    }).turn;
    let resolveCapture!: () => void;
    let captureSignal: AbortSignal | undefined;
    const capture = vi.spyOn(manager, "captureAfter").mockImplementation(
      (_input, options) => new Promise<void>((resolve) => {
        resolveCapture = resolve;
        captureSignal = options?.signal;
        options?.signal?.addEventListener("abort", () => resolve(), {
          once: true,
        });
      }),
    );

    const first = manager.finalize({
      turn: terminal,
      checkpointId: checkpoint.id,
      terminalAssistantMessageId: answer.id,
    });
    const second = manager.finalize({
      turn: terminal,
      checkpointId: checkpoint.id,
      terminalAssistantMessageId: answer.id,
    });
    expect(second).toBe(first);
    await first;

    expect(capture).toHaveBeenCalledTimes(1);
    expect(captureSignal?.aborted).toBe(true);
    expect(runtime.store.turnGitArtifact(turn.id)).toMatchObject({
      status: "failed",
      completeness: "partial",
      patchState: "failed",
      terminalAssistantMessageId: answer.id,
      failureReason: "Capturing turn changes timed out.",
    });

    resolveCapture();
    await Promise.resolve();
    expect(runtime.store.turnGitArtifact(turn.id)?.status).toBe("failed");
    runtime.store.close();
  });

  it("refuses new Git capture after runtime shutdown begins", async () => {
    const runtime = workspace();
    const turn = beginTurn(
      runtime.store,
      runtime.conversationId,
      "turn-shutdown-capture",
    );
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);

    manager.beginShutdown(Date.now() + 1_000);
    await manager.captureBefore({ turn, checkpointId: null });

    expect(runtime.store.turnGitArtifact(turn.id)).toMatchObject({
      status: "unavailable",
      completeness: "unavailable",
      failureReason: "Capturing the pre-turn repository state timed out.",
    });
    runtime.store.close();
  });

  it("does not scan nested Openbravo module repositories when the selected root is not Git", async () => {
    const root = mkdtempSync(join(tmpdir(), "inertia-openbravo-artifacts-"));
    const data = join(root, "data");
    const selectedRoot = join(root, "openbravo");
    const firstModule = join(selectedRoot, "modules", "org.openbravo.client.application");
    const secondModule = join(selectedRoot, "modules", "org.openbravo.service.integration");
    mkdirSync(data);
    mkdirSync(firstModule, { recursive: true });
    mkdirSync(secondModule, { recursive: true });
    for (const [module, filename] of [
      [firstModule, "Application.java"],
      [secondModule, "Integration.java"],
    ] as const) {
      git(module, ["init"]);
      writeFileSync(join(module, filename), "class Before {}\n");
      git(module, ["add", filename]);
      git(module, [
        "-c",
        "user.name=Inertia Test",
        "-c",
        "user.email=test@inertia.local",
        "commit",
        "-m",
        "Initial",
      ]);
      writeFileSync(join(module, filename), "class Changed {}\n");
    }
    roots.push(root);

    const store = new RuntimeStore(join(data, "inertia.sqlite"), selectedRoot);
    const project = store.createProject("Openbravo", selectedRoot);
    const conversation = store.createConversation(project.id, "Nested modules");
    const turn = beginTurn(store, conversation.id, "turn-openbravo-root");
    const manager = new TurnGitArtifactManager(store, data);

    await manager.captureBefore({ turn, checkpointId: null });
    await manager.captureAfter({ turn, checkpointId: null });

    expect(store.turnGitArtifact(turn.id)).toMatchObject({
      status: "unavailable",
      completeness: "unavailable",
      repositoryIdentity: null,
      worktreeIdentity: null,
      absenceReason: "not-repository",
      failureReason: "This workspace is not a Git repository.",
      files: [],
      insertions: 0,
      deletions: 0,
    });
    expect(git(firstModule, ["status", "--short"])).toContain("Application.java");
    expect(git(secondModule, ["status", "--short"])).toContain("Integration.java");
    store.close();
  });

  it("keeps a true Git-root pre-capture failure visible instead of classifying it as absence", async () => {
    const runtime = workspace();
    const turn = beginTurn(runtime.store, runtime.conversationId, "turn-capture-failure");
    const checkpoint = await checkpointFor(
      runtime.store,
      runtime.repository,
      runtime.data,
      runtime.conversationId,
      1,
    );
    git(runtime.repository, ["update-ref", "-d", checkpoint.ref]);
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);

    await manager.captureBefore({ turn, checkpointId: checkpoint.id });

    expect(runtime.store.turnGitArtifact(turn.id)).toMatchObject({
      status: "unavailable",
      completeness: "unavailable",
      absenceReason: null,
      repositoryIdentity: null,
    });
    expect(runtime.store.turnGitArtifact(turn.id)?.failureReason)
      .not.toBe("This workspace is not a Git repository.");
    runtime.store.close();
  });

  it("fails a spent aggregate pre-capture deadline closed exactly once", async () => {
    const runtime = workspace();
    const turn = beginTurn(
      runtime.store,
      runtime.conversationId,
      "turn-pre-capture-timeout",
    );
    const checkpoint = await checkpointFor(
      runtime.store,
      runtime.repository,
      runtime.data,
      runtime.conversationId,
      1,
    );
    const createArtifact = vi.spyOn(runtime.store, "createTurnGitArtifact");
    const manager = new TurnGitArtifactManager(
      runtime.store,
      runtime.data,
      () => new Date(),
      {
        clockMs: () => 0,
        preCaptureTimeoutMs: 1,
      },
    );

    await manager.captureBefore({ turn, checkpointId: checkpoint.id });
    await manager.captureBefore({ turn, checkpointId: checkpoint.id });

    expect(createArtifact).toHaveBeenCalledTimes(1);
    expect(runtime.store.turnGitArtifact(turn.id)).toMatchObject({
      status: "unavailable",
      completeness: "unavailable",
      beforeCheckpointId: checkpoint.id,
      absenceReason: null,
      failureReason: "Capturing the pre-turn repository state timed out.",
    });
    runtime.store.close();
  });

  it("does not publish a private checkpoint after its pre-capture deadline", async () => {
    const runtime = workspace();
    const turn = beginTurn(
      runtime.store,
      runtime.conversationId,
      "turn-private-checkpoint-timeout",
    );
    const manager = new TurnGitArtifactManager(
      runtime.store,
      runtime.data,
      () => new Date(),
      {
        clockMs: () => 0,
        preCaptureTimeoutMs: 1,
      },
    );

    await manager.captureBefore({ turn, checkpointId: null });

    expect(runtime.store.turnGitArtifact(turn.id)).toMatchObject({
      status: "unavailable",
      completeness: "unavailable",
      beforeCheckpointId: null,
      failureReason: "Capturing the pre-turn repository state timed out.",
    });
    expect(git(runtime.repository, [
      "for-each-ref",
      `refs/inertia/checkpoints/${runtime.conversationId}/`,
    ])).toBe("");
    runtime.store.close();
  });

  it("creates the turn's Before turn checkpoint and uses it as the pre-turn state", async () => {
    const runtime = workspace();
    const conversationId = runtime.conversationId;
    const earlier = await checkpointFor(runtime.store, runtime.repository, runtime.data, conversationId, 1);
    const turn = beginTurn(runtime.store, conversationId, "turn-owned-checkpoint");
    writeFileSync(join(runtime.repository, "tracked.txt"), "before\nedited\n");
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);

    const result = await manager.createTurnCheckpoint(turn);
    await manager.captureBefore({ turn, checkpointId: result.checkpointId });

    const checkpoints = runtime.store.conversationDetail(conversationId)!.checkpoints;
    const created = checkpoints.find(({ id }) => id !== earlier.id)!;
    expect(result).toEqual({ checkpointId: created.id, failure: null });
    expect(created).toMatchObject({
      label: "Before turn 2",
      turnIndex: 2,
      turnId: turn.id,
      filesChanged: 1,
      insertions: 1,
      deletions: 0,
    });
    expect(git(runtime.repository, ["show", `${created.ref}:tracked.txt`])).toBe("before\nedited");
    expect(runtime.store.turnGitArtifact(turn.id)).toMatchObject({
      status: "pending",
      beforeCheckpointId: created.id,
    });
    runtime.store.close();
  });

  it("removes the checkpoint ref and reports the failure when its metadata cannot be saved", async () => {
    const runtime = workspace();
    const turn = beginTurn(runtime.store, runtime.conversationId, "turn-checkpoint-count");
    vi.spyOn(runtime.store, "checkpointCount").mockImplementation(() => {
      throw new Error("checkpoint count unavailable");
    });
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);
    const listRefs = () => git(runtime.repository, [
      "for-each-ref",
      "--format=%(refname)",
      `refs/inertia/checkpoints/${runtime.conversationId}/`,
    ]).split("\n").filter(Boolean);

    const result = await manager.createTurnCheckpoint(turn);
    await manager.captureBefore({ turn, checkpointId: result.checkpointId });

    const artifact = runtime.store.turnGitArtifactStorage(turn.id);
    expect(result).toEqual({ checkpointId: null, failure: "Git could not create the checkpoint." });
    expect(runtime.store.conversationDetail(runtime.conversationId)!.checkpoints).toEqual([]);
    expect(listRefs()).toEqual([artifact.beforeRef]);
    expect(artifact.beforeCheckpointId).toBeNull();
    runtime.store.close();
  });

  it("reports a turn checkpoint failure inside a broken repository", async () => {
    const runtime = workspace();
    git(runtime.repository, ["update-ref", `refs/inertia/checkpoints/${runtime.conversationId}`, "HEAD"]);
    const turn = beginTurn(runtime.store, runtime.conversationId, "turn-checkpoint-failure");
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);

    const result = await manager.createTurnCheckpoint(turn);
    await manager.captureBefore({ turn, checkpointId: result.checkpointId });

    expect(result).toEqual({ checkpointId: null, failure: "Git could not create the checkpoint." });
    expect(runtime.store.conversationDetail(runtime.conversationId)!.checkpoints).toEqual([]);
    runtime.store.close();
  });

  it("reports no turn checkpoint failure outside a Git repository", async () => {
    const root = mkdtempSync(join(tmpdir(), "inertia-turn-checkpoint-absent-"));
    const data = join(root, "data");
    const folder = join(root, "folder");
    mkdirSync(data);
    mkdirSync(folder);
    roots.push(root);
    const store = new RuntimeStore(join(data, "inertia.sqlite"), folder);
    const project = store.createProject("Plain folder", folder);
    const conversation = store.createConversation(project.id, "Plain chat");
    const turn = beginTurn(store, conversation.id, "turn-plain-folder");
    const manager = new TurnGitArtifactManager(store, data);

    const result = await manager.createTurnCheckpoint(turn);
    await manager.captureBefore({ turn, checkpointId: result.checkpointId });

    expect(result).toEqual({ checkpointId: null, failure: null });
    expect(store.conversationDetail(conversation.id)!.checkpoints).toEqual([]);
    expect(store.turnGitArtifact(turn.id)).toMatchObject({
      status: "unavailable",
      absenceReason: "not-repository",
    });
    store.close();
  });

  it("keeps a reused patch as recent as the turn that reused it", async () => {
    const runtime = workspace();
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);
    const capture = async (id: string, turnIndex: number) => {
      const turn = beginTurn(runtime.store, runtime.conversationId, id);
      const checkpoint = await checkpointFor(
        runtime.store,
        runtime.repository,
        runtime.data,
        runtime.conversationId,
        turnIndex,
      );
      await manager.captureBefore({ turn, checkpointId: checkpoint.id });
      writeFileSync(join(runtime.repository, "tracked.txt"), "before\nafter\n");
      await manager.captureAfter({ turn, checkpointId: checkpoint.id });
      writeFileSync(join(runtime.repository, "tracked.txt"), "before\n");
      return turn;
    };
    const first = await capture("turn-original", 1);
    const digest = runtime.store.turnGitArtifact(first.id)?.patchDigest;
    expect(digest).toMatch(/^[0-9a-f]{64}$/u);
    const patches = join(runtime.data, "turn-git-artifacts");
    const longAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1_000);
    utimesSync(join(patches, `${digest}.gz`), longAgo, longAgo);
    const hourAgo = new Date(Date.now() - 60 * 60 * 1_000);
    for (let index = 0; index < 200; index += 1) {
      const path = join(patches, `${index.toString(16).padStart(64, "0")}.gz`);
      writeFileSync(path, "older patch");
      utimesSync(path, hourAgo, hourAgo);
    }

    const second = await capture("turn-repeat", 2);

    expect(runtime.store.turnGitArtifact(second.id)).toMatchObject({ patchDigest: digest, patchState: "available" });
    expect(existsSync(join(patches, `${digest}.gz`))).toBe(true);
    expect((await manager.turnDiff(second.id)).patch).toContain("+after");
    runtime.store.close();
  });

  it("reads a turn's diff once its finalization in flight completes", async () => {
    const runtime = workspace();
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);
    const turn = beginTurn(runtime.store, runtime.conversationId, "turn-settling");
    const checkpoint = await checkpointFor(runtime.store, runtime.repository, runtime.data, runtime.conversationId, 1);
    await manager.captureBefore({ turn, checkpointId: checkpoint.id });
    writeFileSync(join(runtime.repository, "tracked.txt"), "before\nafter\n");
    const finalization = manager.finalize({ turn, checkpointId: checkpoint.id });
    await expect(manager.turnDiff(turn.id)).rejects.toThrow("unavailable");
    expect((await manager.settledTurnDiff(turn.id)).patch).toContain("+after");
    await finalization;
    runtime.store.close();
  });

  it("waits for an in-flight finalization only as long as the caller allows", async () => {
    const runtime = workspace();
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);
    const turn = beginTurn(runtime.store, runtime.conversationId, "turn-bounded-settle");
    const checkpoint = await checkpointFor(runtime.store, runtime.repository, runtime.data, runtime.conversationId, 1);
    await manager.captureBefore({ turn, checkpointId: checkpoint.id });
    writeFileSync(join(runtime.repository, "tracked.txt"), "before\nafter\n");

    let release!: () => void;
    const stalled = new Promise<void>((resolve) => { release = resolve; });
    const capture = vi.spyOn(manager, "captureAfter").mockImplementationOnce(async (input, options) => {
      await stalled;
      capture.mockRestore();
      return await manager.captureAfter(input, options);
    });
    const finalization = manager.finalize({ turn, checkpointId: checkpoint.id });

    const started = performance.now();
    await expect(manager.settledTurnDiffWithin(turn.id, { timeoutMs: 50 })).resolves.toBeNull();
    expect(performance.now() - started).toBeLessThan(5_000);
    const controller = new AbortController();
    const aborted = manager.settledTurnDiffWithin(turn.id, { signal: controller.signal, timeoutMs: 60_000 });
    controller.abort();
    await expect(aborted).resolves.toBeNull();

    const waiting = manager.settledTurnDiffWithin(turn.id, { timeoutMs: 60_000 });
    release();
    expect((await waiting)?.patch).toContain("+after");
    await finalization;
    runtime.store.close();
  });

  it("returns null at once for a pending artifact with no finalization under way", async () => {
    const runtime = workspace();
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);
    const turn = beginTurn(runtime.store, runtime.conversationId, "turn-unfinalized");
    await manager.captureBefore({ turn, checkpointId: null });
    expect(runtime.store.turnGitArtifact(turn.id)?.status).toBe("pending");
    await expect(manager.settledTurnDiffWithin(turn.id, { timeoutMs: 60_000 })).resolves.toBeNull();
    await expect(manager.settledTurnDiffWithin("missing-turn", { timeoutMs: 60_000 })).resolves.toBeNull();
    runtime.store.close();
  });

  it("answers live diffs under a host-tool deadline and shares one comparison across close calls", async () => {
    expect(LIVE_TURN_DIFF_TIMEOUT_MS).toBeLessThan(25_000);
    const runtime = workspace();
    let offset = 0;
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data, () => new Date(), {
      clockMs: () => Date.now() + offset,
    });
    const turn = beginTurn(runtime.store, runtime.conversationId, "turn-live");
    await manager.captureBefore({ turn, checkpointId: null });
    const objects = () => git(runtime.repository, ["count-objects", "-v"]);
    writeFileSync(join(runtime.repository, "tracked.txt"), "before\nfirst\n");

    const [first, concurrent] = await Promise.all([
      manager.liveTurnDiff(turn.id),
      manager.liveTurnDiff(turn.id),
    ]);
    expect(first.patch).toContain("+first");
    expect(concurrent).toEqual(first);
    const afterFirst = objects();

    writeFileSync(join(runtime.repository, "tracked.txt"), "before\nsecond\n");
    const reused = await manager.liveTurnDiff(turn.id);
    expect(reused.patch).toBe(first.patch);
    expect(objects()).toBe(afterFirst);

    offset += LIVE_TURN_DIFF_REUSE_MS;
    const fresh = await manager.liveTurnDiff(turn.id);
    expect(fresh.patch).toContain("+second");
    expect(git(runtime.repository, ["for-each-ref", "--format=%(refname)", "refs/inertia/checkpoints/"]).split("\n")).toHaveLength(1);
    runtime.store.close();
  });

  it("ends only the cancelled caller's wait for a shared live diff", async () => {
    const runtime = workspace();
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);
    const turn = beginTurn(runtime.store, runtime.conversationId, "turn-live-cancel");
    await manager.captureBefore({ turn, checkpointId: null });
    writeFileSync(join(runtime.repository, "tracked.txt"), "before\nshared\n");

    const already = new AbortController();
    already.abort();
    await expect(manager.liveTurnDiff(turn.id, { signal: already.signal })).rejects.toThrow("cancelled");

    const leaving = new AbortController();
    const cancelled = manager.liveTurnDiff(turn.id, { signal: leaving.signal });
    const staying = manager.liveTurnDiff(turn.id);
    leaving.abort();
    await expect(cancelled).rejects.toThrow("cancelled");
    expect((await staying).patch).toContain("+shared");
    runtime.store.close();
  });

  it("bounds oversized patches and rejects tampered or out-of-artifact reads", async () => {
    const runtime = workspace();
    const turn = beginTurn(runtime.store, runtime.conversationId, "turn-bounded");
    const checkpoint = await checkpointFor(
      runtime.store,
      runtime.repository,
      runtime.data,
      runtime.conversationId,
      1,
    );
    runtime.store.associateCheckpointWithTurn(
      checkpoint.id,
      runtime.conversationId,
      turn.runId,
      turn.id,
    );
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);
    await manager.captureBefore({ turn, checkpointId: checkpoint.id });
    writeFileSync(join(runtime.repository, "large.txt"), `${"bounded-data-".repeat(190_000)}\n`);
    await manager.captureAfter({ turn, checkpointId: checkpoint.id });

    const artifact = runtime.store.turnGitArtifact(turn.id);
    expect(artifact).toMatchObject({
      status: "partial",
      completeness: "truncated",
      patchState: "truncated",
      files: [expect.objectContaining({ path: "large.txt" })],
    });
    await expect(manager.turnDiff(turn.id, "../outside")).rejects.toThrow(
      "does not belong to this turn artifact",
    );
    const digest = artifact?.patchDigest;
    expect(digest).toMatch(/^[0-9a-f]{64}$/u);
    writeFileSync(
      join(runtime.data, "turn-git-artifacts", `${digest}.gz`),
      "not a valid compressed patch",
    );
    await expect(manager.turnDiff(turn.id)).rejects.toThrow(
      "could not be read safely",
    );
    runtime.store.close();
  });

  it("distinguishes a bounded file summary from a truncated stored patch", async () => {
    const runtime = workspace();
    const turn = beginTurn(runtime.store, runtime.conversationId, "turn-many-files");
    const checkpoint = await checkpointFor(
      runtime.store,
      runtime.repository,
      runtime.data,
      runtime.conversationId,
      1,
    );
    const manager = new TurnGitArtifactManager(runtime.store, runtime.data);
    await manager.captureBefore({ turn, checkpointId: checkpoint.id });
    for (let index = 0; index < 201; index += 1) {
      writeFileSync(
        join(runtime.repository, `bounded-${String(index).padStart(3, "0")}.txt`),
        `file ${index}\n`,
      );
    }

    await manager.captureAfter({ turn, checkpointId: checkpoint.id });

    expect(runtime.store.turnGitArtifact(turn.id)).toMatchObject({
      status: "partial",
      completeness: "truncated",
      patchState: "available",
      insertions: 201,
      deletions: 0,
      failureReason: "This turn changed more than could be recorded, so the file list may be incomplete.",
    });
    expect(runtime.store.turnGitArtifact(turn.id)?.files).toHaveLength(200);
    runtime.store.close();
  }, 45_000);
});
