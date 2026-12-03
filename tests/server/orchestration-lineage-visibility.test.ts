import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import { DailyWorkRepository } from "../../src/server/persistence/daily-work-repository";
import { IdleCompactionCandidateRepository } from "../../src/server/persistence/idle-compaction-candidate-repository";
import {
  CONVERSATION_SUBAGENT_LINEAGE_SCHEMA_VERSION,
  conversationSubagentLineageMigration,
} from "../../src/server/persistence/migrations/conversation-subagent-lineage";
import { PrivateConnectRuntimeGateway } from "../../src/server/private-connect/runtime-gateway";
import {
  createConversationCommandHandler,
  orphanSweepFor,
  sweepOrphanedSubagents,
} from "../../src/server/runtime/commands/conversation-commands";
import { MascotStatusPublisher } from "../../src/server/runtime/mascot-status";
import { ProviderTerminalResumeRegistry } from "../../src/server/provider/terminal-resume";
import { isListedConversation } from "../../src/shared/conversation-listing";
import type { MascotFeed } from "../../src/shared/mascot-feed";
import { normalizePrivateConnectRuntimeGrants } from "../support/private-connect-grants";
import type { PrivateConnectRuntimeAuthorization } from "../../src/shared/private-connect/runtime-contract";
import { createDelegationManagerFixture } from "../support/delegation-manager-fixture";
import {
  cleanupTurnControllerTestDirectories,
  createTurnControllerTestRuntime,
  flushTurnControllerTestPromises,
} from "../support/turn-controller-runtime";

const tempDirs: string[] = [];
const openStores: RuntimeStore[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeStore(prefix: string): { dir: string; store: RuntimeStore; db: Database.Database } {
  const dir = makeTempDir(prefix);
  const store = new RuntimeStore(join(dir, "inertia.sqlite"), dir, { recoverInterruptedRuns: false });
  openStores.push(store);
  const db = (store as unknown as { database: Database.Database }).database;
  return { dir, store, db };
}

afterEach(async () => {
  for (const store of openStores.splice(0)) store.close();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  await cleanupTurnControllerTestDirectories();
});

describe("WS-A atomic subagent lineage, deletion, recovery and visibility", () => {
  it("writes subagent lineage atomically on delegate creation and keeps inertia_create_conversation listed", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const delegatedResult = await f.invoke("inertia_delegate_task", {
        task: "Check the caching layer.",
        title: "Cache check",
      });
      expect(delegatedResult.success).toBe(true);
      const delegatedPayload = JSON.parse(delegatedResult.text) as { conversationId: string };
      const delegatedRow = f.store.conversation(delegatedPayload.conversationId);
      expect(delegatedRow.parentConversationId).toBe(f.source.id);
      expect(delegatedRow.relationshipToParent).toBe("subagent");
      const delegatedShell = f.store.conversationShell(delegatedPayload.conversationId)!;
      expect(delegatedShell.relationshipToParent).toBe("subagent");
      expect(delegatedShell.delegatedFrom).toEqual({ parentConversationId: f.source.id });
      expect(isListedConversation(delegatedShell)).toBe(false);

      const topLevelResult = await f.invoke("inertia_create_conversation", {
        title: "Separate user chat",
        prompt: "Start a separate top-level chat.",
      });
      expect(topLevelResult.success).toBe(true);
      const topLevelPayload = JSON.parse(topLevelResult.text) as { conversationId: string };
      const topLevelRow = f.store.conversation(topLevelPayload.conversationId);
      expect(topLevelRow.parentConversationId).toBeNull();
      expect(topLevelRow.relationshipToParent).toBeNull();
      expect(isListedConversation(f.store.conversationShell(topLevelPayload.conversationId)!)).toBe(true);
    } finally {
      await f.close();
    }
  });

  it("deletes a failed delegate child with no turns and no owned worktree, and keeps one with turns hidden", async () => {
    const f = await createDelegationManagerFixture();
    try {
      const controller = new AbortController();
      const origCreate = f.store.createConversation.bind(f.store);
      const createdIds: string[] = [];
      vi.spyOn(f.store, "createConversation").mockImplementationOnce((...args) => {
        const created = origCreate(...args);
        createdIds.push(created.id);
        controller.abort();
        return created;
      });
      const aborted = await f.invoke("inertia_delegate_task", {
        task: "Abort right after insert",
        title: "Aborted child",
      }, { signal: controller.signal });
      expect(aborted.success).toBe(false);
      expect(aborted.text).toContain("was created under this chat but not dispatched");
      expect(createdIds).toHaveLength(1);
      expect(f.store.conversationShell(createdIds[0]!)).toBeNull();

      vi.spyOn(f.service, "create").mockRejectedValueOnce(new Error("task table write failed"));
      const failedWithTurn = await f.invoke("inertia_delegate_task", {
        task: "Fail after queuing first turn",
        title: "Turn kept hidden",
      });
      expect(failedWithTurn.success).toBe(false);
      const subagents = f.store.shellSnapshot().conversations.filter((c) => c.relationshipToParent === "subagent");
      expect(subagents).toHaveLength(1);
      expect(subagents[0]!.title).toBe("Turn kept hidden");
      expect(subagents[0]!.delegatedFrom).toEqual({ parentConversationId: f.source.id });
      expect(isListedConversation(subagents[0]!)).toBe(false);
    } finally {
      await f.close();
    }
  });

  it("stops active descendant turns and deletes the subagent subtree leaves-first when deleting a parent chat", async () => {
    const runtime = await createTurnControllerTestRuntime({}, { id: randomUUID });
    try {
      const store = runtime.store;
      const parent = store.conversation(runtime.conversationId);
      const child = store.createConversation(parent.projectId, "Child agent", {
        activate: false,
        lineage: { parentConversationId: parent.id, relationshipToParent: "subagent" },
      });
      const grandchild = store.createConversation(parent.projectId, "Grandchild agent", {
        activate: false,
        lineage: { parentConversationId: child.id, relationshipToParent: "subagent" },
      });
      const unrelated = store.createConversation(parent.projectId, "Unrelated chat", { activate: false });

      const grandchildTurn = runtime.controller.queue({
        conversationId: grandchild.id,
        content: "Run deep task",
      }).turn;
      runtime.controller.start(grandchildTurn.id);
      expect(runtime.controller.isActive(grandchild.id)).toBe(true);

      const deletedOrder: string[] = [];
      const originalDelete = store.deleteConversation.bind(store);
      vi.spyOn(store, "deleteConversation").mockImplementation((id, records) => {
        deletedOrder.push(id);
        originalDelete(id, records);
      });

      const handler = createConversationCommandHandler({
        store,
        conversationAttachments: { release: vi.fn(async () => undefined) } as never,
        providers: {} as never,
        backendProfileController: {} as never,
        workspaceRuns: {} as never,
        providerTerminalResumes: new ProviderTerminalResumeRegistry(),
        runtimeSync: { broadcast: vi.fn() } as never,
        deletedConversationIds: new Set(),
        dataDirectory: runtime.directory,
        rememberDeletedConversation: vi.fn(),
        forgetRemoteTranscript: vi.fn(),
        broadcastSnapshot: vi.fn(),
        publicError: (error) => String(error),
        send: vi.fn(),
        turns: runtime.controller,
      });

      const result = await handler({} as never, {
        type: "conversation.delete",
        requestId: "req-delete-subtree",
        payload: { conversationId: parent.id },
      });
      await flushTurnControllerTestPromises();
      expect(result).toBe("mutation");
      expect(deletedOrder).toEqual([grandchild.id, child.id, parent.id]);
      expect(store.conversationShell(grandchild.id)).toBeNull();
      expect(store.conversationShell(child.id)).toBeNull();
      expect(store.conversationShell(parent.id)).toBeNull();
      expect(store.conversationShell(unrelated.id)).not.toBeNull();
      expect(store.shellSnapshot().conversations.map(({ id }) => id)).toEqual([unrelated.id]);
    } finally {
      runtime.store.close();
    }
  });

  it("refuses a parent delete before touching its subagents when the parent cannot be deleted", async () => {
    const runtime = await createTurnControllerTestRuntime({}, { id: randomUUID });
    try {
      const store = runtime.store;
      const parent = store.conversation(runtime.conversationId);
      const child = store.createConversation(parent.projectId, "Child agent", {
        activate: false,
        lineage: { parentConversationId: parent.id, relationshipToParent: "subagent" },
      });
      const childTurn = runtime.controller.queue({ conversationId: child.id, content: "Keep working" }).turn;
      runtime.controller.start(childTurn.id);
      const terminals = new ProviderTerminalResumeRegistry();
      expect(terminals.acquire(parent.id)).toBe(true);
      const deleteConversation = vi.spyOn(store, "deleteConversation");

      const handler = createConversationCommandHandler({
        store,
        conversationAttachments: { release: vi.fn(async () => undefined) } as never,
        providers: {} as never,
        backendProfileController: {} as never,
        workspaceRuns: {} as never,
        providerTerminalResumes: terminals,
        runtimeSync: { broadcast: vi.fn() } as never,
        deletedConversationIds: new Set(),
        dataDirectory: runtime.directory,
        rememberDeletedConversation: vi.fn(),
        forgetRemoteTranscript: vi.fn(),
        broadcastSnapshot: vi.fn(),
        publicError: (error) => String(error),
        send: vi.fn(),
        turns: runtime.controller,
      });

      await expect(handler({} as never, {
        type: "conversation.delete",
        requestId: "req-delete-blocked",
        payload: { conversationId: parent.id },
      })).rejects.toThrow("End the resumed provider terminal before deleting this thread.");
      expect(deleteConversation).not.toHaveBeenCalled();
      expect(store.conversationShell(child.id)).not.toBeNull();
      expect(runtime.controller.isActive(child.id)).toBe(true);

      terminals.release(parent.id);
      const idleChild = store.createConversation(parent.projectId, "Idle child with a run", {
        activate: false,
        lineage: { parentConversationId: parent.id, relationshipToParent: "subagent" },
      });
      store.createWorkspaceRun({
        kind: "agent", projectId: parent.projectId, conversationId: idleChild.id, label: "Child run", detail: null, status: "running", port: null,
      });
      await expect(handler({} as never, {
        type: "conversation.delete",
        requestId: "req-delete-blocked-run",
        payload: { conversationId: parent.id },
      })).rejects.toThrow("Stop the active run or review before deleting this thread.");
      expect(deleteConversation).not.toHaveBeenCalled();
      expect(runtime.controller.isActive(child.id)).toBe(true);
      expect(store.conversationShell(idleChild.id)).not.toBeNull();
    } finally {
      runtime.store.close();
    }
  });

  it("refuses a parent delete before touching its subagents when the parent's worktree would be retained", async () => {
    const runtime = await createTurnControllerTestRuntime({}, { id: randomUUID });
    try {
      const store = runtime.store;
      const projectId = store.conversation(runtime.conversationId).projectId;
      const worktreePath = join(runtime.directory, "retained-worktree");
      mkdirSync(worktreePath);
      const parent = store.createConversation(projectId, "Parent in a worktree", { activate: false, worktreePath });
      const child = store.createConversation(projectId, "Child sharing the worktree", {
        activate: false,
        worktreePath,
        lineage: { parentConversationId: parent.id, relationshipToParent: "subagent" },
      });
      const ownedGet = store.conversationWorktrees.get.bind(store.conversationWorktrees);
      vi.spyOn(store.conversationWorktrees, "get").mockImplementation((conversationId) => conversationId === parent.id
        ? {
            ownsWorktree: true, creationState: "created", path: worktreePath, branch: "inertia/parent",
            branchHead: "a".repeat(40), worktreeId: "worktree-1", repositoryIdentity: "repository-1",
            ownershipToken: "token-1", filesystemReceipt: null,
          } as never
        : ownedGet(conversationId));
      const deleteConversation = vi.spyOn(store, "deleteConversation");
      const handler = createConversationCommandHandler({
        store,
        conversationAttachments: { release: vi.fn(async () => undefined) } as never,
        providers: {} as never,
        backendProfileController: {} as never,
        workspaceRuns: {} as never,
        providerTerminalResumes: new ProviderTerminalResumeRegistry(),
        runtimeSync: { broadcast: vi.fn() } as never,
        deletedConversationIds: new Set(),
        dataDirectory: runtime.directory,
        rememberDeletedConversation: vi.fn(),
        forgetRemoteTranscript: vi.fn(),
        broadcastSnapshot: vi.fn(),
        publicError: (error) => String(error),
        send: vi.fn(),
        turns: runtime.controller,
      });

      await expect(handler({} as never, {
        type: "conversation.delete",
        requestId: "req-delete-retained-worktree",
        payload: { conversationId: parent.id },
      })).rejects.toThrow("is still registered");
      expect(deleteConversation).not.toHaveBeenCalled();
      expect(store.conversationShell(child.id)).not.toBeNull();
      expect(store.conversationShell(parent.id)).not.toBeNull();
    } finally {
      runtime.store.close();
    }
  });

  it("sweeps orphaned subagent conversations with full delete cleanup, including orphans the sweep itself leaves", async () => {
    const { store, dir } = makeStore("inertia-orphan-sweep-");
    const project = store.createProject("Repo", dir);
    const listed = store.createConversation(project.id, "Listed chat", { activate: false });
    const doomedParent = store.createConversation(project.id, "Doomed parent", { activate: false });
    const orphan = store.createConversation(project.id, "Orphaned child", {
      activate: false,
      lineage: { parentConversationId: doomedParent.id, relationshipToParent: "subagent" },
    });
    const orphanChild = store.createConversation(project.id, "Orphan's child", {
      activate: false,
      lineage: { parentConversationId: orphan.id, relationshipToParent: "subagent" },
    });
    const liveChild = store.createConversation(project.id, "Live child", {
      activate: false,
      lineage: { parentConversationId: listed.id, relationshipToParent: "subagent" },
    });

    store.deleteConversation(doomedParent.id);
    expect(store.orphanedSubagentIds()).toEqual([orphan.id]);
    expect(isListedConversation(store.conversationShell(orphan.id)!)).toBe(false);

    const revokeForConversation = vi.fn();
    const rememberDeletedConversation = vi.fn();
    const onConversationDeleted = vi.fn();
    const beforeConversationDelete = vi.fn(() => () => undefined);
    const removed = await sweepOrphanedSubagents({
      store,
      conversationAttachments: { release: vi.fn(async () => undefined) } as never,
      providers: {} as never,
      backendProfileController: {} as never,
      workspaceRuns: {} as never,
      providerTerminalResumes: new ProviderTerminalResumeRegistry(),
      runtimeSync: { broadcast: vi.fn() } as never,
      deletedConversationIds: new Set(),
      dataDirectory: dir,
      rememberDeletedConversation,
      forgetRemoteTranscript: vi.fn(),
      broadcastSnapshot: vi.fn(),
      publicError: (error) => String(error),
      send: vi.fn(),
      agentSecrets: { revokeForConversation },
      watchers: { onConversationArchived: vi.fn(), beforeConversationDelete },
      onConversationDeleted,
    });
    expect(removed).toBe(2);
    expect(store.conversationShell(orphan.id)).toBeNull();
    expect(store.conversationShell(orphanChild.id)).toBeNull();
    expect(store.orphanedSubagentIds()).toEqual([]);
    expect(store.conversationShell(listed.id)).not.toBeNull();
    expect(store.conversationShell(liveChild.id)).not.toBeNull();
    for (const id of [orphan.id, orphanChild.id]) {
      expect(revokeForConversation).toHaveBeenCalledWith(id);
      expect(rememberDeletedConversation).toHaveBeenCalledWith(id);
      expect(beforeConversationDelete).toHaveBeenCalledWith(id);
      expect(onConversationDeleted).toHaveBeenCalledWith(id, project.id);
    }
  });

  it("starts the orphan sweep once when the conversation command handler is created", async () => {
    const { store, dir } = makeStore("inertia-orphan-sweep-start-");
    const project = store.createProject("Repo", dir);
    const doomedParent = store.createConversation(project.id, "Doomed parent", { activate: false });
    const orphan = store.createConversation(project.id, "Orphaned child", {
      activate: false,
      lineage: { parentConversationId: doomedParent.id, relationshipToParent: "subagent" },
    });
    store.deleteConversation(doomedParent.id);
    const rememberDeletedConversation = vi.fn();
    const dependencies = {
      store,
      conversationAttachments: { release: vi.fn(async () => undefined) } as never,
      providers: {} as never,
      backendProfileController: {} as never,
      workspaceRuns: {} as never,
      providerTerminalResumes: new ProviderTerminalResumeRegistry(),
      runtimeSync: { broadcast: vi.fn() } as never,
      deletedConversationIds: new Set<string>(),
      dataDirectory: dir,
      rememberDeletedConversation,
      forgetRemoteTranscript: vi.fn(),
      broadcastSnapshot: vi.fn(),
      publicError: (error: unknown) => String(error),
      send: vi.fn(),
    };
    createConversationCommandHandler(dependencies);
    const sweep = orphanSweepFor(store);
    createConversationCommandHandler(dependencies);
    expect(orphanSweepFor(store)).toBe(sweep);
    await expect(sweep).resolves.toBe(1);
    expect(store.conversationShell(orphan.id)).toBeNull();
    expect(rememberDeletedConversation).toHaveBeenCalledWith(orphan.id);
  });

  it("excludes subagents from archived count, archived page, referenced archived refs and idle compaction, and rolls their Daily Work into the root", () => {
    const { store, dir, db } = makeStore("inertia-visibility-sql-");
    const project = store.createProject("Work", dir);
    const parent = store.createConversation(project.id, "Parent chat", {
      providerId: "claude",
      model: "claude-sonnet",
      activate: false,
    });
    const archivedListed = store.createConversation(project.id, "Archived listed", {
      providerId: "claude",
      model: "claude-sonnet",
      activate: false,
    });
    const subagentActive = store.createConversation(project.id, "Active subagent", {
      providerId: "claude",
      model: "claude-sonnet",
      activate: false,
      lineage: { parentConversationId: parent.id, relationshipToParent: "subagent" },
    });
    const subagentArchived = store.createConversation(project.id, "Failed archived subagent", {
      providerId: "claude",
      model: "claude-sonnet",
      activate: false,
      lineage: { parentConversationId: parent.id, relationshipToParent: "subagent" },
    });

    store.archiveConversation(archivedListed.id, true);
    store.archiveConversation(subagentArchived.id, true);

    const snapshot = store.shellSnapshot();
    expect(snapshot.archivedConversationCount).toBe(1);
    expect(snapshot.archivedDelegatedChildren?.map(({ id }) => id)).toEqual([subagentArchived.id]);
    expect(snapshot.archivedConversationRefs?.map(({ id }) => id)).not.toContain(subagentArchived.id);

    const page = store.archivedConversations({ limit: 20 });
    expect(page.total).toBe(1);
    expect(page.conversations.map(({ id }) => id)).toEqual([archivedListed.id]);

    const now = new Date().toISOString();
    for (const chat of [parent, subagentActive]) {
      const turn = store.beginAgentTurn({
        id: `turn-${chat.id}`,
        runId: `run-${chat.id}`,
        conversationId: chat.id,
        content: "Work",
        providerId: "claude",
        harnessId: "claude-agent-sdk",
        backendProfileId: "native:claude:sdk",
        model: "claude-sonnet",
        reasoningEffort: "",
        interactionMode: "build",
        accessMode: "supervised",
        configurationRevision: 1,
        association: "authoritative",
        requestedAt: now,
      }).turn;
      store.updateAgentTurnLifecycle(turn.id, {
        status: "completed",
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        usageAtCompletion: {
          usedTokens: 50_000,
          totalProcessedTokens: 1_500,
          totalProcessedScope: "thread",
          maxTokens: 200_000,
          compactsAutomatically: false,
          inputTokens: 1000,
          outputTokens: 500,
          cachedInputTokens: 0,
          cacheWriteInputTokens: 0,
          reasoningOutputTokens: 0,
          capturedAt: now,
        },
      });
      db.prepare(`
        INSERT OR REPLACE INTO thread_usage (
          conversation_id, turn_id, used_tokens, total_processed_tokens, total_processed_scope,
          max_tokens, input_tokens, cached_input_tokens, cache_write_input_tokens,
          output_tokens, reasoning_output_tokens, compacts_automatically,
          last_request_started_at, prompt_cache_lifetime_ms, prompt_cache_source, updated_at
        ) VALUES (?, ?, 50000, 1500, 'thread', 200000, 1000, 0, 0, 500, 0, 0, ?, 300000, 'assumed', ?)
      `).run(chat.id, turn.id, now, now);
    }

    const today = now.slice(0, 10);
    const dayStart = new Date(`${today}T00:00:00.000Z`);
    const dayEnd = new Date(dayStart.getTime() + 86_400_000);
    const daily = new DailyWorkRepository(db).read({
      date: today,
      fromInclusive: dayStart.toISOString(),
      toExclusive: dayEnd.toISOString(),
      timeZone: "UTC",
    });
    expect(daily.conversations.map(({ conversationId }) => conversationId)).toContain(parent.id);
    expect(daily.conversations.map(({ conversationId }) => conversationId)).not.toContain(subagentActive.id);
    expect(daily.conversations.map(({ conversationId }) => conversationId)).not.toContain(subagentArchived.id);
    expect(daily.totals.turnCount).toBe(2);
    expect(daily.conversations.find(({ conversationId }) => conversationId === parent.id)).toMatchObject({ turnCount: 2 });

    const idleCandidates = new IdleCompactionCandidateRepository(() => db).candidates({
      startedSince: dayStart.toISOString(),
      startedBefore: dayEnd.toISOString(),
      minimumTokens: 10_000,
    });
    expect(idleCandidates.map(({ conversationId }) => conversationId)).toEqual([parent.id]);
  });

  it("ignores subagents in MascotStatusPublisher and keeps them out of PrivateConnectRuntimeGateway listings while their root grants access", async () => {
    const { store, dir } = makeStore("inertia-mascot-pc-");
    const project = store.createProject("App", dir);
    const parent = store.createConversation(project.id, "Parent chat", { activate: false });
    const child = store.createConversation(project.id, "Subagent chat", {
      activate: false,
      lineage: { parentConversationId: parent.id, relationshipToParent: "subagent" },
    });
    const now = new Date().toISOString();
    for (const chat of [parent, child]) {
      store.beginAgentTurn({
        id: `turn-${chat.id}`,
        runId: `run-${chat.id}`,
        conversationId: chat.id,
        content: "Run",
        providerId: "codex",
        harnessId: "codex-app-server",
        backendProfileId: "native:codex:app-server",
        model: "gpt-test",
        reasoningEffort: "high",
        interactionMode: "build",
        accessMode: "supervised",
        configurationRevision: 1,
        association: "authoritative",
        requestedAt: now,
      });
    }

    const feeds: MascotFeed[] = [];
    const mascot = new MascotStatusPublisher(
      (feed) => { feeds.push(feed); },
      (id) => store.conversationShell(id),
      () => project.name,
      (task) => task(),
    );
    const snapshot = store.shellSnapshot();
    mascot.replace(snapshot.conversations, snapshot.projects, snapshot.runs);
    mascot.observe({
      type: "conversation.shell.updated",
      conversation: store.conversationShell(child.id)!,
      runs: [],
    });
    const latestFeed = feeds.at(-1)!;
    expect(latestFeed.chats.map(({ conversationId }) => conversationId)).toEqual([parent.id]);
    mascot.close();

    const gateway = new PrivateConnectRuntimeGateway({
      shell: () => store.shellSnapshot(),
      conversation: (id) => store.conversationShell(id),
      detail: (id) => store.conversationDetail(id),
      isConversationActive: () => false,
      preparePrompt: async () => undefined,
      queuePrompt: () => ({ turnId: "unused" }),
      stopRun: () => ({ stopped: true, alreadyStopped: false }),
    });
    const subject: PrivateConnectRuntimeAuthorization = {
      deviceId: "11111111-1111-4111-8111-111111111111",
      sessionId: "22222222-2222-4222-8222-222222222222",
      scopes: ["view", "prompt"],
      projectIds: [project.id],
      grants: normalizePrivateConnectRuntimeGrants([{ projectId: project.id, conversationIds: [], includeFutureConversations: false, legacyProjectWide: true }]),
      grantVersion: 1,
      expiresAt: "2030-01-01T00:00:00.000Z",
    };
    const state = await gateway.request(subject, {
      type: "state.get",
      requestId: "33333333-3333-4333-8333-333333333333",
    });
    expect(state.ok && state.result.kind === "state" && state.result.state.conversations.map(({ id }) => id))
      .toEqual([parent.id]);
    expect(await gateway.request(subject, {
      type: "conversation.get",
      requestId: "44444444-4444-4444-8444-444444444444",
      conversationId: child.id,
    })).toMatchObject({ ok: true });
    store.archiveConversation(parent.id, true);
    expect(await gateway.request(subject, {
      type: "run.stop",
      requestId: "55555555-5555-4555-8555-555555555555",
      conversationId: child.id,
      runId: `run-${child.id}`,
    })).toMatchObject({ ok: false, code: "not-found" });
  });

  it("round-trips parent-child-grandchild lineage through recovery export/import and skips subagents whose parent is missing", async () => {
    const source = makeStore("inertia-recovery-src-");
    const project = source.store.createProject("Recovery Repo", source.dir);
    const parent = source.store.createConversation(project.id, "Root chat", { activate: false });
    const child = source.store.createConversation(project.id, "Child agent", {
      activate: false,
      lineage: { parentConversationId: parent.id, relationshipToParent: "subagent" },
    });
    const grandchild = source.store.createConversation(project.id, "Grandchild agent", {
      activate: false,
      lineage: { parentConversationId: child.id, relationshipToParent: "subagent" },
    });
    source.db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run("2026-01-01T00:00:00.000Z", parent.id);
    source.db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run("2026-01-02T00:00:00.000Z", child.id);
    source.db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run("2026-01-03T00:00:00.000Z", grandchild.id);

    const serialized = source.store.exportRecoveryData();
    const dest = makeStore("inertia-recovery-dst-");
    const destRoot = makeTempDir("inertia-recovery-dst-root-");
    const imported = await dest.store.importRecoveryData(serialized, destRoot);
    expect(imported.conversations).toBe(3);

    const all = dest.store.shellSnapshot().conversations;
    const importedParent = all.find(({ title }) => title === "Root chat")!;
    const importedChild = all.find(({ title }) => title === "Child agent")!;
    const importedGrandchild = all.find(({ title }) => title === "Grandchild agent")!;
    expect(isListedConversation(importedParent)).toBe(true);
    expect(importedChild.relationshipToParent).toBe("subagent");
    expect(importedChild.delegatedFrom).toEqual({ parentConversationId: importedParent.id });
    expect(importedGrandchild.relationshipToParent).toBe("subagent");
    expect(importedGrandchild.delegatedFrom).toEqual({ parentConversationId: importedChild.id });

    const missingParentExport = JSON.parse(serialized) as {
      projects: Array<{ conversations: Array<{ title: string }> }>;
    };
    missingParentExport.projects[0]!.conversations = missingParentExport.projects[0]!.conversations
      .filter(({ title }) => title !== "Root chat");
    const dest2 = makeStore("inertia-recovery-dst2-");
    const destRoot2 = makeTempDir("inertia-recovery-dst2-root-");
    const skipped = await dest2.store.importRecoveryData(JSON.stringify(missingParentExport), destRoot2);
    expect(skipped.conversations).toBe(0);
    const recovered = dest2.store.shellSnapshot().conversations;
    expect(recovered.some(({ title }) => title === "Child agent" || title === "Grandchild agent")).toBe(false);
    expect(dest2.db.prepare("SELECT COUNT(*) AS count FROM conversations WHERE title IN ('Child agent', 'Grandchild agent')").get())
      .toEqual({ count: 0 });
  });

  it("enforces migration 136 backfill, triggers, and orphan SET NULL behaviour", () => {
    const { store, dir, db } = makeStore("inertia-m136-triggers-");
    expect(CONVERSATION_SUBAGENT_LINEAGE_SCHEMA_VERSION).toBe(136);
    const project = store.createProject("Mig", dir);
    const parent = store.createConversation(project.id, "Parent", { activate: false });
    const child = store.createConversation(project.id, "Child", {
      activate: false,
      lineage: { parentConversationId: parent.id, relationshipToParent: "subagent" },
    });

    expect(() => db.prepare(`
      INSERT INTO conversations (
        id, project_id, title, provider_id, model, reasoning_effort, interaction_mode,
        access_mode, status, parent_conversation_id, relationship_to_parent, created_at, updated_at
      ) VALUES ('bad-paired', ?, 'Bad', 'codex', '', '', 'build', 'supervised', 'idle', NULL, 'subagent', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    `).run(project.id)).toThrow(/conversation lineage must name its parent/u);

    expect(() => db.prepare(`
      UPDATE conversations SET relationship_to_parent = NULL WHERE id = ?
    `).run(child.id)).toThrow(/conversation lineage is immutable/u);

    expect(() => db.prepare(`
      UPDATE conversations SET parent_conversation_id = ? WHERE id = ?
    `).run(child.id, parent.id)).toThrow(/conversation lineage is immutable/u);

    db.prepare("DELETE FROM conversations WHERE id = ?").run(parent.id);
    const orphanRow = db.prepare("SELECT parent_conversation_id, relationship_to_parent FROM conversations WHERE id = ?")
      .get(child.id) as { parent_conversation_id: string | null; relationship_to_parent: string | null };
    expect(orphanRow).toEqual({ parent_conversation_id: null, relationship_to_parent: "subagent" });

    const pre = new Database(":memory:");
    try {
      pre.pragma("foreign_keys = ON");
      pre.exec(`
        CREATE TABLE conversations (id TEXT PRIMARY KEY, updated_at TEXT NOT NULL);
        CREATE TABLE delegated_tasks (
          task_id TEXT PRIMARY KEY,
          parent_conversation_id TEXT NOT NULL,
          child_conversation_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE agent_thread_operations (
          id TEXT PRIMARY KEY,
          source_conversation_id TEXT,
          child_conversation_id TEXT,
          tool_name TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE agent_turns (id TEXT PRIMARY KEY);
        INSERT INTO conversations (id, updated_at) VALUES
          ('p1', '2026-01-01T00:00:00.000Z'),
          ('c-task', '2026-01-01T00:00:01.000Z'),
          ('c-failed-op', '2026-01-01T00:00:02.000Z'),
          ('c-missing-parent', '2026-01-01T00:00:03.000Z');
        INSERT INTO delegated_tasks (task_id, parent_conversation_id, child_conversation_id, kind, created_at)
        VALUES ('t1', 'p1', 'c-task', 'original', '2026-01-01T00:00:01.000Z');
        INSERT INTO agent_thread_operations (id, source_conversation_id, child_conversation_id, tool_name, created_at)
        VALUES
          ('op1', 'p1', 'c-failed-op', 'inertia_delegate_task', '2026-01-01T00:00:02.000Z'),
          ('op2', 'deleted-parent', 'c-missing-parent', 'inertia_delegate_task', '2026-01-01T00:00:03.000Z');
      `);
      pre.exec(conversationSubagentLineageMigration.up as string);
      const rows = pre.prepare("SELECT id, parent_conversation_id, relationship_to_parent FROM conversations ORDER BY id")
        .all() as Array<{ id: string; parent_conversation_id: string | null; relationship_to_parent: string | null }>;
      expect(rows).toEqual([
        { id: "c-failed-op", parent_conversation_id: "p1", relationship_to_parent: "subagent" },
        { id: "c-missing-parent", parent_conversation_id: null, relationship_to_parent: null },
        { id: "c-task", parent_conversation_id: "p1", relationship_to_parent: "subagent" },
        { id: "p1", parent_conversation_id: null, relationship_to_parent: null },
      ]);
      expect(createHash("sha256").update(conversationSubagentLineageMigration.name).digest("hex")).toHaveLength(64);
    } finally {
      pre.close();
    }
  });
});
