import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import {
  createManagedConversation,
  delegateCreateInput,
  preflightCreateConversation,
  type AgentThreadCreateDependencies,
} from "../../src/server/runtime/agent-thread-create";
import { ConversationCreationService } from "../../src/server/runtime/conversation-creation-service";
import {
  DELEGATE_TASK_TOOL,
  DELEGATION_TOOL_DEFINITIONS,
  delegateTaskSchema,
} from "../../src/server/runtime/delegation/task-tools";
import { DelegationTaskService } from "../../src/server/runtime/delegation/task-service";
import { isListedConversation } from "../../src/shared/conversation-listing";
import type { Conversation } from "../../src/shared/contracts";

const tempDirs: string[] = [];
const openStores: RuntimeStore[] = [];

function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Inertia Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Inertia Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

function initGitRepo(dir: string): string {
  git(dir, ["init", "-b", "main"]);
  writeFileSync(join(dir, "README.md"), "initial\n", "utf8");
  git(dir, ["add", "README.md"]);
  git(dir, ["commit", "-m", "initial commit"]);
  return git(dir, ["rev-parse", "HEAD"]);
}

function createHarness(repoDir: string): {
  dataDir: string;
  store: RuntimeStore;
  creation: ConversationCreationService;
  delegation: DelegationTaskService;
  makeDeps(): AgentThreadCreateDependencies;
  reserveAndDelegate(parent: Conversation, args: Parameters<typeof delegateTaskSchema.parse>[0]): Promise<{
    childId: string;
    taskId: string;
    workspace: string;
  }>;
} {
  const dataDir = makeTempDir("inertia-isolation-data-");
  const store = new RuntimeStore(join(dataDir, "inertia.sqlite"), dataDir, { recoverInterruptedRuns: false });
  openStores.push(store);
  const providers = {
    resolveModelRoute: () => ({ providerId: "codex" as const }),
  };
  const backendProfileController = {
    validateSelection: (selection: unknown) => selection,
    readiness: async () => null,
  };
  const workspaceRuns = {
    trackSourceControl: async (
      _title: string,
      _projectId: string,
      _conversationId: string | undefined,
      _workspacePath: string,
      _requestId: string,
      task: () => Promise<unknown>,
    ) => await task(),
  };
  const creation = new ConversationCreationService({
    store,
    providers: providers as never,
    backendProfileController: backendProfileController as never,
    workspaceRuns: workspaceRuns as never,
    dataDirectory: dataDir,
    providerInfo: () => [{ id: "codex", canRun: true, statusMessage: null }] as never,
    broadcastSnapshot: vi.fn(),
  });
  const delegation = new DelegationTaskService({
    store,
    turns: {
      activeIdentity: () => null,
      isActive: () => false,
      isReleasing: () => false,
      cancelExact: () => false,
    } as never,
    interactions: { approvals: new Map(), inputs: new Map() },
    queue: () => undefined,
  });
  let seq = 0;
  const turns = {
    activeConversationIds: () => [],
    queue: ({ conversationId, content }: { conversationId: string; content: string }) => {
      seq += 1;
      const conversation = store.conversation(conversationId);
      const begun = store.beginAgentTurn({
        id: `turn-${seq}`,
        runId: `run-${seq}`,
        conversationId,
        content,
        providerId: conversation.providerId,
        harnessId: conversation.modelSelection.harnessId,
        backendProfileId: conversation.modelSelection.backendProfileId,
        model: conversation.modelSelection.modelId,
        reasoningEffort: conversation.modelSelection.reasoningEffort ?? "",
        interactionMode: conversation.interactionMode,
        accessMode: conversation.accessMode,
        configurationRevision: 1,
        association: "authoritative",
      });
      return { turn: begun.turn };
    },
    start: () => true,
    failBeforeStart: vi.fn(),
  };
  const makeDeps = (): AgentThreadCreateDependencies => ({
    store,
    providers: providers as never,
    backendProfileController: backendProfileController as never,
    creation,
    turns: turns as never,
    providerTerminalResumes: { acquire: () => true, isActive: () => false, release: () => undefined },
    delegation,
    providerInfo: () => [{ id: "codex", canRun: true, statusMessage: null }] as never,
    broadcastSnapshot: vi.fn(),
    now: () => new Date().toISOString(),
  });
  const reserveAndDelegate = async (
    parent: Conversation,
    rawArgs: Parameters<typeof delegateTaskSchema.parse>[0],
  ) => {
    const parsed = delegateTaskSchema.parse(rawArgs);
    const deps = makeDeps();
    const createArgs = delegateCreateInput(parsed, parent);
    await preflightCreateConversation(deps, parent, createArgs);
    const parentTurn = turns.queue({ conversationId: parent.id, content: "Parent work" }).turn;
    const reserved = store.agentThreadManagement.reserve({
      sourceConversationId: parent.id,
      sourceTurnId: parentTurn.id,
      sourceRunId: parentTurn.runId,
      toolCallId: `call-${++seq}`,
      toolName: DELEGATE_TASK_TOOL,
      requestFingerprint: createHash("sha256").update(`fp-${seq}`).digest("hex"),
      inputChars: parsed.task.length,
      now: new Date().toISOString(),
    });
    if (reserved.kind !== "reserved") throw new Error("Failed to reserve operation");
    store.agentThreadManagement.transition(reserved.operation.id, ["approval-pending"], "approved", {}, new Date().toISOString());
    const result = await createManagedConversation(
      deps,
      { conversation: parent, turn: parentTurn },
      createArgs,
      reserved.operation.id,
      new AbortController().signal,
      parsed,
    );
    expect(result.success).toBe(true);
    const view = JSON.parse(result.text) as { taskId: string; conversationId: string };
    const storedTask = store.orchestration.delegation.reads.task(view.taskId)!;
    return { childId: view.conversationId, taskId: view.taskId, workspace: storedTask.workspace };
  };
  void repoDir;
  return { dataDir, store, creation, delegation, makeDeps, reserveAndDelegate };
}

afterEach(() => {
  for (const store of openStores.splice(0)) store.close();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("WS-A checkout isolation (shared and worktree)", () => {
  it("advertises isolation in JSON schema, hides deprecated workspace, and lets isolation win when both are supplied", () => {
    const tool = DELEGATION_TOOL_DEFINITIONS.find(({ name }) => name === DELEGATE_TASK_TOOL)!;
    const properties = (tool.inputSchema as { properties: Record<string, unknown> }).properties;
    expect(properties.isolation).toEqual({ enum: ["shared", "worktree"] });
    expect(properties.workspace).toBeUndefined();
    expect(tool.description).toContain("a worktree starts at your last commit; commit first if the agent needs your edits");

    const legacyParsed = delegateTaskSchema.parse({
      task: "Legacy call",
      workspace: { kind: "isolated" },
    });
    expect(delegateCreateInput(legacyParsed, { interactionMode: "build" }).workspace)
      .toEqual({ kind: "isolated" });

    const bothParsed = delegateTaskSchema.parse({
      task: "Both given",
      isolation: "shared",
      workspace: { kind: "isolated" },
    });
    const created = delegateCreateInput(bothParsed, { interactionMode: "build" });
    expect(created.isolation).toBe("shared");
    expect(created.workspace).toBeUndefined();

    const defaultParsed = delegateTaskSchema.parse({ task: "Default isolation" });
    expect(delegateCreateInput(defaultParsed, { interactionMode: "build" }).isolation).toBe("shared");
  });

  it("shares the parent's worktree with external ownership (owns_worktree=0) and shares project root when parent has no worktree", async () => {
    const repoDir = makeTempDir("inertia-iso-shared-");
    initGitRepo(repoDir);
    const h = createHarness(repoDir);
    const project = h.store.createProject("Shared Repo", repoDir);

    const rootParent = h.store.createConversation(project.id, "Root parent", {
      providerId: "codex",
      model: "gpt-test",
      activate: false,
    });
    const rootChild = await h.reserveAndDelegate(rootParent, { task: "Inspect project root" });
    expect(rootChild.workspace).toBe("project");
    const rootChildChat = h.store.conversation(rootChild.childId);
    expect(rootChildChat.worktreePath).toBeNull();
    expect(rootChildChat.parentConversationId).toBe(rootParent.id);
    expect(rootChildChat.relationshipToParent).toBe("subagent");
    expect(isListedConversation(h.store.conversationShell(rootChild.childId)!)).toBe(false);

    const worktreeParent = await h.creation.create({
      projectId: project.id,
      title: "Worktree parent",
      providerId: "codex",
      model: "gpt-test",
      activate: false,
      useWorktree: true,
    }, "req-parent-wt");
    expect(worktreeParent.worktreePath).not.toBeNull();

    const wtChild = await h.reserveAndDelegate(worktreeParent, {
      task: "Inspect parent worktree",
      isolation: "shared",
    });
    expect(wtChild.workspace).toBe("reuse-current");
    const wtChildChat = h.store.conversation(wtChild.childId);
    expect(resolve(wtChildChat.worktreePath!)).toBe(resolve(worktreeParent.worktreePath!));
    expect(wtChildChat.branch).toBe(worktreeParent.branch);
    const ownership = h.store.conversationWorktrees.get(wtChild.childId);
    expect(ownership?.ownsWorktree).toBe(false);
    expect(ownership?.creationState).toBe("external");
  });

  it("gives a scratch parent's shared subagent its own scratch folder", async () => {
    const repoDir = makeTempDir("inertia-iso-scratch-");
    const h = createHarness(repoDir);
    const scratchProject = await h.creation.ensureScratchProject();
    const scratchParent = await h.creation.create({
      projectId: scratchProject.id,
      title: "Scratch parent",
      providerId: "codex",
      model: "gpt-test",
      activate: false,
    }, "req-scratch-parent");
    expect(scratchParent.worktreePath).not.toBeNull();

    const child = await h.reserveAndDelegate(scratchParent, { task: "Scratch subagent" });
    expect(child.workspace).toBe("project");
    const childChat = h.store.conversation(child.childId);
    expect(childChat.worktreePath).not.toBeNull();
    expect(resolve(childChat.worktreePath!)).not.toBe(resolve(scratchParent.worktreePath!));
    expect(childChat.relationshipToParent).toBe("subagent");
  });

  it("creates an isolated worktree from a worktree parent's HEAD commit and from a detached HEAD", async () => {
    const repoDir = makeTempDir("inertia-iso-wt-");
    const initialSha = initGitRepo(repoDir);
    const h = createHarness(repoDir);
    const project = h.store.createProject("Worktree Repo", repoDir);

    const worktreeParent = await h.creation.create({
      projectId: project.id,
      title: "Feature parent",
      providerId: "codex",
      model: "gpt-test",
      activate: false,
      useWorktree: true,
    }, "req-feature-parent");
    writeFileSync(join(worktreeParent.worktreePath!, "feature.txt"), "from parent worktree\n", "utf8");
    git(worktreeParent.worktreePath!, ["add", "feature.txt"]);
    git(worktreeParent.worktreePath!, ["commit", "-m", "parent worktree commit"]);
    const parentCommitSha = git(worktreeParent.worktreePath!, ["rev-parse", "HEAD"]);
    expect(parentCommitSha).not.toBe(initialSha);

    const isolatedFromParent = await h.reserveAndDelegate(worktreeParent, {
      task: "Work in isolated checkout from parent HEAD",
      isolation: "worktree",
    });
    expect(isolatedFromParent.workspace).toBe("isolated");
    const isolatedChild = h.store.conversation(isolatedFromParent.childId);
    expect(isolatedChild.worktreePath).not.toBeNull();
    expect(isolatedChild.branch).toBe(`inertia/${isolatedChild.id.slice(0, 8)}`);
    expect(git(isolatedChild.worktreePath!, ["rev-parse", "HEAD"])).toBe(parentCommitSha);
    expect(h.store.conversationWorktrees.get(isolatedChild.id)?.ownsWorktree).toBe(true);

    git(worktreeParent.worktreePath!, ["checkout", "--detach", parentCommitSha]);
    const detachedChild = await h.reserveAndDelegate(worktreeParent, {
      task: "Work in isolated checkout from detached HEAD",
      isolation: "worktree",
    });
    expect(detachedChild.workspace).toBe("isolated");
    const detachedChat = h.store.conversation(detachedChild.childId);
    expect(detachedChat.worktreePath).not.toBeNull();
    expect(detachedChat.branch).toBe(`inertia/${detachedChat.id.slice(0, 8)}`);
    expect(git(detachedChat.worktreePath!, ["rev-parse", "HEAD"])).toBe(parentCommitSha);
  });

  it("raises a clear error when requesting isolation=worktree in a non-Git project", async () => {
    const nonGitDir = makeTempDir("inertia-iso-nongit-");
    const h = createHarness(nonGitDir);
    const project = h.store.createProject("Plain Folder", nonGitDir);
    const parent = h.store.createConversation(project.id, "Plain parent", {
      providerId: "codex",
      model: "gpt-test",
      activate: false,
    });
    await expect(
      h.reserveAndDelegate(parent, { task: "Need a worktree", isolation: "worktree" }),
    ).rejects.toThrow(/Git repository/u);
  });
});
