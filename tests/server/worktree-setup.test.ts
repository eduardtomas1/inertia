import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import * as environment from "../../src/server/environment";
import { migrateRuntimeDatabase } from "../../src/server/persistence/migrations/runtime-catalog";
import { WORKTREE_SETUP_SCHEMA_VERSION } from "../../src/server/persistence/migrations/worktree-setup";
import { inspectProjectIdentity } from "../../src/server/project-identity";
import * as restricted from "../../src/server/restricted-cli-runner";
import { AgentThreadManager } from "../../src/server/runtime/agent-thread-manager";
import { createWorktreeSetupCommandHandler } from "../../src/server/runtime/commands/worktree-setup-commands";
import { ConversationCreationService } from "../../src/server/runtime/conversation-creation-service";
import { DuoLaunchCoordinator } from "../../src/server/runtime/duo/duo-launch-coordinator";
import { defaultDuoWorktreeOperations } from "../../src/server/runtime/duo/duo-worktree-recovery";
import { WorkspaceRunController } from "../../src/server/runtime/workspace-run-controller";
import { resolveSetupAction } from "../../src/server/runtime/worktree-setup-action";
import { WorktreeSetupCleanupError } from "../../src/server/runtime/worktree-setup-service";
import { WorktreeSetupIncompleteError } from "../../src/server/workspace-path-authority";
import type { ModelSelection, ServerEvent } from "../../src/shared/contracts";
import { clientCommandSchema } from "../../src/shared/contracts/client-command";
import { parseServerEvent } from "../../src/shared/contracts/server-event-schema";
import { removeTemporaryDirectory } from "../helpers/temporary-directory";
import { beginStoreTurn, storeTurnInput } from "../support/delegation-manager-fixture";
import { connectRuntime } from "../support/runtime-event-queue";
import { startTestRuntime } from "../support/test-runtime";

const cleanups: (() => Promise<void>)[] = [];
const marker = "require('node:fs').appendFileSync('prepared', '1')";
const failsOnce = marker + "; if (require('node:fs').statSync('prepared').size === 1) process.exit(1)";

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function fixture(script = marker, args: string[] = []) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "inertia-setup-")));
  const workspace = join(root, "workspace");
  const dataDirectory = join(root, "data");
  mkdirSync(workspace);
  mkdirSync(dataDirectory);
  const git = (...command: string[]) => execFileSync("git", command, { cwd: workspace });
  git("init", "--initial-branch=main");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Test");
  writeFileSync(join(workspace, "package.json"), JSON.stringify({ scripts: { setup: "touch untrusted" } }));
  git("add", "package.json");
  git("commit", "-m", "Fixture");
  const store = new RuntimeStore(join(dataDirectory, "inertia.sqlite"), workspace);
  cleanups.push(async () => {
    store.close();
    await removeTemporaryDirectory(root);
  });
  const project = store.createProject("Studio", workspace, await inspectProjectIdentity(workspace));
  const projectId = project.id;
  const action = { id: randomUUID() as string, name: "Prepare", executable: process.execPath, args: ["-e", script, ...args] };
  const setActions = (actions: (typeof action)[]) => store.updateProject(projectId, {
    preferences: { ...store.project(projectId).preferences!, actions },
  });
  setActions([action]);
  const broadcastSnapshot = vi.fn();
  const onWorktreeReady = vi.fn();
  const workspaceRuns = new WorkspaceRunController(store, {} as never, broadcastSnapshot, () => false, vi.fn());
  const providers = { resolveModelRoute: () => ({ providerId: "codex" }) } as never;
  const backendProfileController = {
    validateSelection: (selection: unknown) => selection,
    readiness: async () => null,
  } as never;
  const testHooks: { afterIsolatedWorktreeCreate?: () => void } = {};
  const lifetime = new AbortController();
  const creation = new ConversationCreationService({
    store, providers, backendProfileController, workspaceRuns, dataDirectory, broadcastSnapshot, testHooks, onWorktreeReady,
    lifetime: lifetime.signal,
  });
  const { setup } = creation;
  const version = () => ({ projectId, expectedUpdatedAt: store.project(projectId).updatedAt });
  const trust = async (includeAgents = false) => {
    const approval = await setup.preview({ ...version(), actionId: action.id, includeAgents });
    expect(approval.executable).toBe(realpathSync.native(process.execPath));
    await setup.configure({ ...version(), approval: { actionId: action.id, digest: approval.digest, includeAgents } });
    return approval;
  };
  const payload = { projectId, title: "Chat", providerId: "codex", useWorktree: true } as const;
  const create = (draftConversationId = randomUUID()) => creation.create({ ...payload, draftConversationId }, randomUUID());
  const status = (id: string) => store.conversationWorktrees.setup.status(projectId, id);
  const ticket = (conversationId: string) => {
    const { digest, attempt } = status(conversationId)!;
    return { projectId, conversationId, digest, attempt };
  };
  return { store, workspace, dataDirectory, projectId, action, setActions, version, setup, trust, creation, payload, broadcastSnapshot,
    create, status, ticket, onWorktreeReady, testHooks, providers, backendProfileController, workspaceRuns, lifetime };
}

function gate() {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  return { waiting, release };
}

async function duoFixture() {
  const context = await fixture();
  const { store, trust, providers, dataDirectory, workspaceRuns, setup, payload } = context;
  await trust();
  const worktrees = defaultDuoWorktreeOperations();
  const inspect = vi.spyOn(worktrees, "inspectWorktree");
  const validateSelection = vi.fn((selection: ModelSelection) => selection);
  const readiness = vi.fn(async (): Promise<{ ready: boolean } | null> => null);
  type Request = { conversationId: string; content: string };
  const queuePair = vi.fn((id: string, [left, right]: [Request, Request]) => store.beginPairedAgentTurns(id, [
    storeTurnInput(store, left.conversationId, left.content),
    storeTurnInput(store, right.conversationId, right.content),
  ]));
  const coordinator = () => new DuoLaunchCoordinator(store, providers, { validateSelection, readiness } as never,
    { queuePair } as never, dataDirectory, () => [{ id: "codex", canRun: true }] as never, { workspaceRuns, setup, worktrees });
  const side = { ...payload, accessMode: "supervised", interactionMode: "build", activate: false } as const;
  const input: Parameters<DuoLaunchCoordinator["prepare"]>[0] = {
    launchId: randomUUID(), prompt: "Compare these changes.", sides: [side, { ...side, title: "Right" }],
    comparison: { projectId: payload.projectId, title: "Judge", providerId: "codex", activate: false },
  };
  return { ...context, coordinator, duo: coordinator(), input, queuePair, inspect, validateSelection, readiness };
}

describe("trusted worktree setup", { timeout: 60_000 }, () => {
  it("upgrades existing projects and worktrees with no approval or setup attempt, including on reopen", () => {
    const database = new Database(":memory:");
    try {
      migrateRuntimeDatabase(database, WORKTREE_SETUP_SCHEMA_VERSION - 1);
      const now = new Date().toISOString();
      database.prepare(`
        INSERT INTO projects (id, name, path, normalized_path, repository_relative_path,
          git_repository_limit, color, status, created_at, updated_at)
        VALUES ('studio', 'Studio', '/repo', '/repo', '.', 16, '#6f76d9', 'ready', ?, ?)
      `).run(now, now);
      database.prepare(`
        INSERT INTO conversations (id, project_id, title, provider_id, model, status, created_at, updated_at)
        VALUES ('chat', 'studio', 'Chat', 'codex', 'test', 'idle', ?, ?)
      `).run(now, now);
      database.prepare("INSERT INTO conversation_worktree_ownership (conversation_id, path) VALUES ('chat', '/repo')").run();
      migrateRuntimeDatabase(database);
      migrateRuntimeDatabase(database);
      expect(database.prepare("SELECT worktree_setup_json FROM projects").pluck().get()).toBeNull();
      expect(database.prepare("SELECT * FROM conversation_worktree_ownership").get()).toMatchObject({
        path: "/repo", setup_digest: null, setup_attempt: 0, setup_state: null, setup_failure: null,
      });
    } finally { database.close(); }
  });

  it("prevents detached windows from approving a command or resolving a worktree", async () => {
    const setup = { preview: vi.fn(), configure: vi.fn(), resolve: vi.fn() };
    const handler = createWorktreeSetupCommandHandler(setup as never, vi.fn(), vi.fn());
    const detached = { kind: "detached-chat", conversationId: randomUUID(), clientId: randomUUID() } as const;
    for (const type of handler.commandTypes!) {
      await expect(handler({} as never, { type, payload: {}, requestId: randomUUID() } as never, detached)).rejects.toThrow(/main window/);
    }
    for (const operation of Object.values(setup)) expect(operation).not.toHaveBeenCalled();
  });

  it.each([false, true])("publishes setup and protects early sends through the runtime protocol (activate %s)", async (activate) => {
    const { workspace, dataDirectory, store, action, projectId } = await fixture(failsOnce);
    store.close();
    const generation = randomUUID();
    const runtime = await startTestRuntime({
      dataDirectory, defaultWorkspacePath: workspace, enableProviders: false,
      runtimeGenerationId: generation + ":1", systemBootId: "test:" + generation,
    });
    try {
      const { socket, events } = await connectRuntime(runtime.websocketUrl);
      try {
        type Reply = Extract<ServerEvent, { type: "request.result" | "request.ok" }>;
        const request = async (type: string, payload: object) => {
          const requestId = randomUUID();
          socket.send(JSON.stringify({ type, requestId, payload }));
          const reply = await events.nextForRequest(requestId, (event): event is Reply =>
            event.type === "request.result" || event.type === "request.ok", Date.now() + 30_000);
          parseServerEvent(reply);
          return reply;
        };
        const welcome = await events.next((event): event is Extract<ServerEvent, { type: "server.welcome" }> =>
          event.type === "server.welcome");
        const expectedUpdatedAt = welcome.snapshot.projects.find(({ id }) => id === projectId)!.updatedAt;
        const preview = await request("worktree.setup.preview", { projectId, expectedUpdatedAt, actionId: action.id, includeAgents: false });
        if (preview.type !== "request.result" || preview.result.kind !== "worktree.setup.preview") throw new Error("Missing preview");
        const { digest, includeAgents, actionId } = preview.result.approval;
        await request("worktree.setup.configure", { projectId, expectedUpdatedAt, approval: { digest, includeAgents, actionId } });
        const conversationId = randomUUID();
        const state = (wanted: "running" | "failed" | "ready") => events.next(
          (event): event is Extract<ServerEvent, { type: "snapshot.updated" }> =>
            event.type === "snapshot.updated" && event.snapshot.conversations.some((chat) => chat.id === conversationId
              && chat.worktreePath !== null && (chat.worktreeSetup?.state ?? "ready") === wanted), wanted);
        const creating = request("conversation.create", {
          projectId, title: "Test", activate, draftConversationId: conversationId, useWorktree: true,
        });
        if (activate) {
          await events.next((event): event is Extract<ServerEvent, { type: "snapshot.updated" }> =>
            event.type === "snapshot.updated" && event.snapshot.activeConversationId === conversationId
              && event.snapshot.conversations.some((chat) => chat.id === conversationId && chat.worktreePath === null));
          await expect(request("message.send", { conversationId, content: "Early message", attachments: [] }))
            .rejects.toThrow(/worktree setup/i);
        }
        const created = await creating;
        expect(created).toMatchObject({ type: "request.result", result: { kind: "conversation.created", conversationId, worktreeSetupFailed: true } });
        parseServerEvent(await state("running"));
        const failed = await state("failed");
        parseServerEvent(failed);
        const paused = failed.snapshot.conversations.find((chat) => chat.id === conversationId)!;
        expect(paused.worktreeSetup).toMatchObject({ digest, attempt: 1, failure: "failed" });
        await expect(request("conversation.context.create", {
          sourceConversationId: randomUUID(), targetConversationId: conversationId, acknowledgedWorkspaceDifference: false,
        })).rejects.toThrow(/Resolve worktree setup/i);
        await request("worktree.setup.resolve", { projectId, conversationId, digest, attempt: 1, decision: "retry" });
        const ready = await state("ready");
        parseServerEvent(ready);
        expect(ready.snapshot.conversations.find((chat) => chat.id === conversationId)?.worktreePath).toBe(paused.worktreePath);
        expect(readFileSync(join(paused.worktreePath!, "prepared"), "utf8")).toBe("11");
      } finally { socket.close(); }
    } finally { await runtime.close(); }
  });

  it("starts off and only prepares a newly owned checkout with the exact literal arguments once", async () => {
    const literal = "x & echo unsafe > injected";
    const script = "require('node:fs').appendFileSync('prepared', JSON.stringify([process.cwd(), process.argv[1], process.env.OPENAI_API_KEY]))";
    const { create, store, projectId, trust, workspace, creation, payload, status, onWorktreeReady } = await fixture(script, [literal]);
    const first = await create();
    expect(existsSync(join(first.worktreePath!, "prepared"))).toBe(false);
    expect(existsSync(join(first.worktreePath!, "untrusted"))).toBe(false);
    const approval = await trust();
    expect(store.snapshot().projects.find((item) => item.id === projectId)?.worktreeSetup).toEqual(approval);
    const created = await create();
    const path = store.conversationPath(created.id);
    expect(path).toBe(created.worktreePath);
    expect(status(created.id)).toBeUndefined();
    expect(onWorktreeReady).toHaveBeenLastCalledWith(created.id);
    await creation.create({ ...payload, useWorktree: false }, randomUUID());
    await creation.create({ ...payload, useWorktree: false, worktreePath: path }, randomUUID());
    expect(readFileSync(join(path, "prepared"), "utf8")).toBe(JSON.stringify([path, literal, null]));
    expect(existsSync(join(path, "injected"))).toBe(false);
    expect(existsSync(join(workspace, "prepared"))).toBe(false);
  });

  it("binds approval to the saved action, scope and project revision and invalidates edits", async () => {
    const { setup, store, version, action, projectId, trust, setActions, workspace } = await fixture();
    const initial = version();
    const approval = await trust();
    expect(store.updateProject(projectId, { name: "Renamed" }).worktreeSetup).toEqual(approval);
    await expect(setup.configure({ ...initial, approval: null })).rejects.toThrow(/changed/);
    await expect(setup.configure({ ...version(), approval: { ...approval, includeAgents: true } })).rejects.toThrow(/changed/);
    await expect(setup.preview({ ...version(), actionId: randomUUID(), includeAgents: false })).rejects.toThrow(/existing/);
    setActions([{ ...action, args: [] }]);
    expect(store.project(projectId).worktreeSetup).toBeUndefined();
    await expect(setup.configure({ ...version(), approval })).rejects.toThrow(/changed/);
    setActions([action]);
    expect(store.project(projectId).worktreeSetup).toBeUndefined();
    await trust();
    setActions([]);
    expect(store.project(projectId).worktreeSetup).toBeUndefined();
    expect(store.updateProject(projectId, { worktreeSetup: approval } as never).worktreeSetup).toBeUndefined();
    for (const executable of ["./run", join(workspace, "run")]) {
      setActions([{ ...action, executable }]);
      await expect(setup.preview({ ...version(), actionId: action.id, includeAgents: false })).rejects.toThrow(/installed/);
    }
    const command = { type: "worktree.setup.configure", requestId: randomUUID() };
    expect(clientCommandSchema.safeParse({ ...command, payload: { ...version(), approval } }).success).toBe(false);
    expect(clientCommandSchema.safeParse({ ...command, payload: { ...version(), approval: null, cwd: workspace } }).success).toBe(false);
  });

  it("discards relative and checkout-controlled PATH entries, including aliases, and excludes provider tokens", async () => {
    const { workspace, dataDirectory, store, projectId, setActions, action } = await fixture();
    const alias = join(dirname(dataDirectory), "alias");
    symlinkSync(workspace, alias, process.platform === "win32" ? "junction" : "dir");
    const command = basename(process.execPath);
    writeFileSync(join(workspace, command), "untrusted", { mode: 0o755 });
    const installed = dirname(realpathSync.native(process.execPath));
    vi.spyOn(environment, "providerEnvironment").mockResolvedValue({
      pathEntries: ["", ".", workspace, alias, dataDirectory, installed],
      env: { OPENAI_API_KEY: "private", GIT_DIR: workspace, NODE_OPTIONS: "--inspect", PATH: workspace },
    });
    setActions([{ ...action, executable: command }]);
    const resolved = await resolveSetupAction(store.project(projectId), dataDirectory, action.id, false);
    expect(resolved.approval.executable).toBe(realpathSync.native(process.execPath));
    expect(resolved.environment.PATH).toBe(installed);
    expect(resolved.environment).not.toHaveProperty("OPENAI_API_KEY");
    expect(resolved.environment).not.toHaveProperty("NODE_OPTIONS");
    expect(resolved.environment).not.toHaveProperty("GIT_DIR");
    setActions([{ ...action, executable: join(alias, command) }]);
    await expect(resolveSetupAction(store.project(projectId), dataDirectory, action.id, false)).rejects.toThrow(/installed/);
  });

  it("excludes the canonical repository, common Git directory and data folder when the recorded roots are aliases", async () => {
    const { workspace, dataDirectory, store, projectId, action, setActions } = await fixture();
    const common = join(dirname(workspace), "git-common");
    mkdirSync(common);
    const roots = [workspace, common, dataDirectory];
    const aliases = roots.map((root, index) => {
      const alias = join(dirname(workspace), `root-${index}`);
      symlinkSync(root, alias, process.platform === "win32" ? "junction" : "dir");
      writeFileSync(join(root, "untrusted.exe"), "preview only", { mode: 0o755 });
      return alias;
    });
    const installed = dirname(realpathSync.native(process.execPath));
    vi.spyOn(environment, "providerEnvironment").mockResolvedValue({ pathEntries: [...roots, ...aliases, installed], env: {} });
    const resolve = () => resolveSetupAction({
      ...store.project(projectId), repositoryRoot: aliases[0]!, repositoryIdentity: `git:${aliases[1]}`,
    }, aliases[2]!, action.id, false);
    expect((await resolve()).environment.PATH).toBe(installed);
    for (const root of roots) {
      setActions([{ ...action, executable: join(root, "untrusted.exe") }]);
      await expect(resolve()).rejects.toThrow(/outside the repository/);
    }
  });

  it.skipIf(process.platform === "win32")("identifies name-dependent shims and never substitutes another PATH entry", async () => {
    const { workspace, action, setActions, setup, version } = await fixture();
    const folder = dirname(workspace);
    const shim = join(folder, "volta-shim");
    writeFileSync(shim, "preview only", { mode: 0o755 });
    symlinkSync(shim, join(folder, basename(process.execPath)));
    vi.spyOn(environment, "providerEnvironment").mockResolvedValue({
      pathEntries: [folder, dirname(process.execPath)], env: {},
    });
    setActions([{ ...action, executable: basename(process.execPath) }]);
    await expect(setup.preview({ ...version(), actionId: action.id, includeAgents: false })).rejects.toThrow(/shim.*direct path/);
  });

  it.runIf(process.platform === "win32")("rejects unsafe Windows shim arguments before approval", async () => {
    const { workspace, action, setActions, setup, version } = await fixture();
    const executable = join(dirname(workspace), "prepare.cmd");
    writeFileSync(executable, "@echo preview only");
    setActions([{ ...action, executable, args: ["check", "a & b"] }]);
    await expect(setup.preview({ ...version(), actionId: action.id, includeAgents: false })).rejects.toThrow(/native executable/);
  });

  it("requires a fresh preview when a local executable is replaced or the approved scope belongs to another project", async () => {
    const { setup, store, version, workspace, projectId, setActions, action } = await fixture();
    const executable = join(dirname(workspace), "prepare.exe");
    writeFileSync(executable, "preview only", { mode: 0o755 });
    const replacement = { ...action, executable };
    setActions([replacement]);
    const approval = await setup.preview({ ...version(), actionId: action.id, includeAgents: false });
    const nested = join(workspace, "nested");
    mkdirSync(nested);
    const other = store.createProject("Separate", nested, await inspectProjectIdentity(nested));
    const updated = store.updateProject(other.id, { preferences: { ...other.preferences!, actions: [replacement] } });
    await expect(setup.configure({ projectId: other.id, expectedUpdatedAt: updated.updatedAt, approval })).rejects.toThrow(/changed/);
    writeFileSync(executable, "a different file");
    await expect(setup.configure({ ...version(), approval })).rejects.toThrow(/changed/);
    expect(store.project(projectId).worktreeSetup).toBeUndefined();
  });

  it("keeps failed worktrees blocked across recovery, then accepts exactly one user retry", async () => {
    const { create, trust, store, status, ticket, setup, onWorktreeReady } = await fixture(failsOnce);
    await trust();
    const id = randomUUID();
    await expect(create(id)).rejects.toThrow(/worktree was kept/);
    const path = store.conversation(id).worktreePath!;
    expect(readFileSync(join(path, "prepared"), "utf8")).toBe("1");
    expect(onWorktreeReady).not.toHaveBeenCalled();
    expect(() => store.conversationPath(id)).toThrow(WorktreeSetupIncompleteError);
    expect(status(id)).toMatchObject({ state: "failed", failure: "failed", attempt: 1 });
    expect(store.conversationShell(id)?.worktreeSetup).toEqual(status(id));
    store.recoverInterruptedRuns();
    const retry = { ...ticket(id), decision: "retry" } as const;
    const results = await Promise.allSettled([setup.resolve(retry), setup.resolve(retry)]);
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(store.conversationPath(id)).toBe(path);
    expect(readFileSync(join(path, "prepared"), "utf8")).toBe("11");
    await expect(setup.resolve(retry)).rejects.toThrow(/changed/);
    expect(status(id)).toBeUndefined();
  });

  it("checks approval again after Git finishes and never substitutes an edited action during retry", async () => {
    const { create, trust, store, testHooks, status, setActions, action, setup, ticket } = await fixture();
    await trust();
    testHooks.afterIsolatedWorktreeCreate = () => { setActions([{ ...action, args: ["-e", marker + ";"] }]); };
    const id = randomUUID();
    await expect(create(id)).rejects.toThrow(/changed/);
    expect(status(id)?.failure).toBe("changed");
    await trust();
    await expect(setup.resolve({ ...ticket(id), decision: "retry" })).rejects.toThrow(/changed/);
    await setup.resolve({ ...ticket(id), decision: "skip" });
    expect(existsSync(join(store.conversationPath(id), "prepared"))).toBe(false);
  });

  it("runs a corrected setup once on the same held checkout only after explicit main-window review", async () => {
    const { create, trust, store, action, setActions, setup, ticket, status } = await fixture("process.exit(1)");
    await trust();
    const id = randomUUID();
    await expect(create(id)).rejects.toThrow(/unsuccessfully/);
    const held = ticket(id);
    const path = store.conversation(id).worktreePath!;
    const run = vi.spyOn(restricted, "runRestrictedCli");
    setActions([{ ...action, args: ["-e", marker] }]);
    const approved = await trust();
    const update = { ...held, decision: "update", approvedDigest: approved.digest } as const;
    const command = { type: "worktree.setup.resolve", requestId: randomUUID(), payload: update } as const;
    for (const payload of [
      { ...held, decision: "update" }, { ...update, approvedDigest: held.digest }, { ...update, approvedDigest: "bad" },
      { ...update, decision: "retry" }, { ...update, decision: "skip" }, { ...update, args: ["untrusted"] },
    ]) expect(clientCommandSchema.safeParse({ ...command, payload }).success).toBe(false);
    const onReady = vi.fn();
    const handler = createWorktreeSetupCommandHandler(setup, onReady, vi.fn());
    const parsed = clientCommandSchema.parse(command);
    await expect(handler({} as never, parsed, { kind: "detached-chat", conversationId: id, clientId: randomUUID() }))
      .rejects.toThrow(/main window/);
    await expect(setup.resolve({ ...held, decision: "retry" })).rejects.toThrow(/changed/);
    await expect(setup.resolve({ ...update, digest: approved.digest })).rejects.toThrow(/changed/);
    await expect(setup.resolve({ ...update, approvedDigest: "b".repeat(64) })).rejects.toThrow(/changed/);
    await expect(setup.resolve({ ...update, attempt: held.attempt + 1 })).rejects.toThrow(/changed/);
    expect(ticket(id)).toEqual(held);
    expect(run).not.toHaveBeenCalled();
    const result = await Promise.allSettled([
      handler({} as never, parsed, { kind: "main" }),
      setup.resolve(update),
      setup.resolve({ ...held, decision: "skip" }),
    ]);
    expect(result.map(({ status }) => status)).toEqual(["fulfilled", "rejected", "rejected"]);
    expect(run).toHaveBeenCalledExactlyOnceWith(approved.executable, ["-e", marker], expect.objectContaining({ cwd: path }));
    expect(onReady).toHaveBeenCalledExactlyOnceWith(id);
    expect(store.conversationPath(id)).toBe(path);
    expect(readFileSync(join(path, "prepared"), "utf8")).toBe("1");
    expect(status(id)).toBeUndefined();
    await expect(setup.resolve(update)).rejects.toThrow(/changed/);
  });

  it("keeps the original hold if a newly approved executable changes before the user runs it", async () => {
    const { workspace, create, trust, version, action, setActions, setup, ticket, status } = await fixture("process.exit(1)");
    await trust();
    const id = randomUUID();
    await expect(create(id)).rejects.toThrow(/unsuccessfully/);
    const held = status(id);
    const executable = join(dirname(workspace), "updated.exe");
    writeFileSync(executable, "reviewed", { mode: 0o755 });
    setActions([{ ...action, executable, args: [] }]);
    const approval = await setup.preview({ ...version(), actionId: action.id, includeAgents: false });
    await setup.configure({ ...version(), approval });
    writeFileSync(executable, "replaced after approval");
    const run = vi.spyOn(restricted, "runRestrictedCli").mockResolvedValue({ stdout: "", stderr: "" });
    await expect(setup.resolve({ ...ticket(id), decision: "update", approvedDigest: approval.digest }))
      .rejects.toThrow(/changed/);
    expect(status(id)).toEqual(held);
    expect(run).not.toHaveBeenCalled();
  });

  it("accepts a path alias only when it resolves to the same owned checkout", async () => {
    const { create, trust, store, dataDirectory, workspace, ticket, setup, status } = await fixture(failsOnce);
    await trust();
    const id = randomUUID();
    await expect(create(id)).rejects.toThrow(/unsuccessfully/);
    const receipt = store.conversationWorktrees.get(id);
    if (receipt?.creationState !== "created") throw new Error("Missing checkout receipt.");
    const alias = join(dirname(dataDirectory), "checkout");
    symlinkSync(receipt.path, alias, process.platform === "win32" ? "junction" : "dir");
    const get = vi.spyOn(store.conversationWorktrees, "get");
    get.mockReturnValueOnce({ ...receipt, path: workspace });
    await expect(setup.resolve({ ...ticket(id), decision: "retry" })).rejects.toThrow(/verify/);
    expect(status(id)?.failure).toBe("identity");
    expect(existsSync(join(workspace, "prepared"))).toBe(false);
    get.mockReturnValueOnce({ ...receipt, path: alias });
    await setup.resolve({ ...ticket(id), decision: "retry" });
    expect(readFileSync(join(receipt.path, "prepared"), "utf8")).toBe("11");
  });

  it("binds a new attempt atomically and preserves cleanup acknowledgement across stale updates", async () => {
    const { create, trust, store, version, setActions, action, setup, ticket, status } = await fixture();
    await trust();
    const run = vi.spyOn(restricted, "runRestrictedCli").mockResolvedValue({ stdout: "", stderr: "" })
      .mockRejectedValueOnce(new restricted.RestrictedCliError("cleanup", "private"));
    const id = randomUUID();
    await expect(create(id)).rejects.toBeInstanceOf(WorktreeSetupCleanupError);
    const held = ticket(id);
    const revised = { ...action, args: ["-e", marker + ";"] };
    setActions([revised]);
    const approved = await trust();
    const update = { ...held, decision: "update", approvedDigest: approved.digest } as const;
    await expect(setup.resolve(update)).rejects.toThrow(/Check that all setup processes/);
    const receipt = store.conversationWorktrees.get(id);
    if (receipt?.creationState !== "created") throw new Error("Missing checkout receipt.");
    const repository = store.conversationWorktrees.setup;
    const start = repository.startUpdated.bind(repository);
    expect(start(held, receipt, approved, version().expectedUpdatedAt, false)).toBe(false);
    expect(start(held, { ...receipt, worktreeId: "another" }, approved, version().expectedUpdatedAt, true)).toBe(false);
    vi.spyOn(repository, "startUpdated").mockImplementationOnce((...args) => {
      setActions([action]);
      return start(...args);
    });
    await expect(setup.resolve({ ...update, acknowledgedCleanup: true })).rejects.toThrow(/changed/);
    expect(ticket(id)).toEqual(held);
    expect(status(id)?.failure).toBe("cleanup");
    expect(run).toHaveBeenCalledOnce();
    setActions([revised]);
    await trust();
    run.mockRejectedValueOnce(new restricted.RestrictedCliError("failed", "private"));
    await expect(setup.resolve({ ...update, acknowledgedCleanup: true })).rejects.toThrow(/unsuccessfully/);
    expect(status(id)).toEqual({ digest: approved.digest, state: "failed", failure: "failed", attempt: held.attempt + 1 });
    await expect(setup.resolve({ ...update, acknowledgedCleanup: true })).rejects.toThrow(/changed/);
    await setup.resolve({ ...ticket(id), decision: "retry" });
    expect(status(id)).toBeUndefined();
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("surfaces interrupted setup without replay and excludes scheduled runs even with agent opt-in", async () => {
    const { creation, payload, create, trust, store, dataDirectory, status, setup, ticket } = await fixture();
    await trust(true);
    const scheduled = await creation.create(payload, randomUUID(), undefined, { setupOrigin: "scheduled" });
    expect(existsSync(join(store.conversationPath(scheduled.id), "prepared"))).toBe(false);
    const chat = await create();
    const database = new Database(join(dataDirectory, "inertia.sqlite"));
    try {
      database.prepare("UPDATE conversation_worktree_ownership SET setup_state = 'running' WHERE conversation_id = ?").run(chat.id);
    } finally { database.close(); }
    store.recoverInterruptedRuns();
    expect(status(chat.id)).toMatchObject({ state: "failed", failure: "interrupted", attempt: 1 });
    expect(() => store.conversationPath(chat.id)).toThrow(WorktreeSetupIncompleteError);
    await setup.resolve({ ...ticket(chat.id), decision: "skip" });
    expect(readFileSync(join(store.conversationPath(chat.id), "prepared"), "utf8")).toBe("1");
  });

  it.each(["setup", "activity"])("stops via %s and does not retry in a substituted worktree", async (via) => {
    const { create, trust, store, ticket, setup, status, dataDirectory, workspace, setActions, action, workspaceRuns } =
      await fixture(marker + "; setTimeout(()=>{}, 30000)");
    await trust();
    const id = randomUUID();
    const target = join(dataDirectory, "worktrees", id);
    const creation = expect(create(id)).rejects.toThrow(/stopped/);
    await vi.waitFor(() => expect(existsSync(join(target, "prepared"))).toBe(true), { timeout: 25_000 });
    expect(store.conversationShell(id)?.worktreeSetup?.state).toBe("running");
    expect(() => store.conversationPath(id)).toThrow(WorktreeSetupIncompleteError);
    if (via === "activity") {
      const activity = store.snapshot().runs.find((item) => item.conversationId === id && item.status === "running")!;
      expect(await workspaceRuns.stopManagedAction(activity.id)).toBe(true);
    } else {
      await setup.resolve({ ...ticket(id), decision: "cancel" });
    }
    expect(status(id)?.failure).toBe("cancelled");
    await creation;
    writeFileSync(join(target, ".git"), "gitdir: " + join(workspace, ".git") + "\n", { flag: "r+" });
    await expect(setup.resolve({ ...ticket(id), decision: "retry" })).rejects.toThrow(/verify/);
    expect(status(id)?.failure).toBe("identity");
    const substituted = status(id);
    setActions([{ ...action, args: ["-e", marker] }]);
    const approved = await trust();
    await expect(setup.resolve({ ...ticket(id), decision: "update", approvedDigest: approved.digest })).rejects.toThrow(/verify/);
    expect(status(id)).toEqual(substituted);
    expect(readFileSync(join(target, "prepared"), "utf8")).toBe("1");
    expect(existsSync(join(workspace, "prepared"))).toBe(false);
  });

  it("does not launch or claim an attempt if its origin was cancelled while Git was creating the checkout", async () => {
    const { creation, payload, trust, status, testHooks, onWorktreeReady } = await fixture();
    await trust();
    const origin = new AbortController();
    const run = vi.spyOn(restricted, "runRestrictedCli");
    testHooks.afterIsolatedWorktreeCreate = () => origin.abort();
    const id = randomUUID();
    await expect(creation.create({ ...payload, draftConversationId: id }, randomUUID(), undefined,
      { setupOrigin: { signal: origin.signal } })).rejects.toThrow(/stopped/);
    expect(status(id)).toMatchObject({ state: "failed", failure: "cancelled", attempt: 0 });
    expect(run).not.toHaveBeenCalled();
    expect(onWorktreeReady).not.toHaveBeenCalled();
  });

  it("waits for process-tree cleanup before confirming either stop path and requires acknowledgement on failure", async () => {
    const { create, store, setup, status, ticket, trust, workspaceRuns } = await fixture();
    await trust();
    const cleanup = gate();
    const run = vi.spyOn(restricted, "runRestrictedCli").mockImplementation(async () => {
      await cleanup.waiting;
      throw new restricted.RestrictedCliError("cleanup", "private diagnostic");
    });
    const id = randomUUID();
    const creation = create(id).catch((error: unknown) => error);
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce(), { timeout: 25_000 });
    const activity = store.snapshot().runs.find((item) => item.conversationId === id && item.status === "running")!;
    const resolved = vi.fn();
    const observed = vi.fn();
    const stops = Promise.allSettled([
      setup.resolve({ ...ticket(id), decision: "cancel" }).finally(resolved),
      workspaceRuns.stopManagedAction(activity.id).finally(() => {
        observed(status(id));
        resolved();
      }),
    ]);
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(run.mock.calls[0]![2].signal?.aborted).toBe(true);
      expect(resolved).not.toHaveBeenCalled();
      expect(status(id)?.state).toBe("running");
    } finally { cleanup.release(); }
    for (const result of await stops) {
      expect(result).toMatchObject({ status: "rejected", reason: expect.any(WorktreeSetupCleanupError) });
    }
    expect(observed).toHaveBeenCalledWith(expect.objectContaining({ state: "failed", failure: "cleanup" }));
    expect(await creation).toBeInstanceOf(WorktreeSetupCleanupError);
    expect(status(id)).toMatchObject({ state: "failed", failure: "cleanup" });
    expect(store.workspaceRun(activity.id).detail).not.toContain("private diagnostic");
    for (const decision of ["skip", "retry"] as const) {
      await expect(setup.resolve({ ...ticket(id), decision })).rejects.toThrow(/Check that all setup processes/);
    }
    await setup.resolve({ ...ticket(id), decision: "skip", acknowledgedCleanup: true });
    expect(status(id)).toBeUndefined();
    expect(run).toHaveBeenCalledOnce();
  });

  it("bounds concurrent actions and drains all of them as interrupted on shutdown", { timeout: 120_000 }, async () => {
    const { create, setup, status, ticket, trust, lifetime, onWorktreeReady } = await fixture();
    await trust();
    const cleanup = gate();
    const run = vi.spyOn(restricted, "runRestrictedCli").mockImplementation(async () => {
      await cleanup.waiting;
      throw new restricted.RestrictedCliError("timeout", "aborted");
    });
    const ids = Array.from({ length: 5 }, () => randomUUID());
    const creations = Promise.allSettled(ids.map((id) => create(id)));
    const closed = vi.fn();
    try {
      await vi.waitFor(() => {
        expect(run).toHaveBeenCalledTimes(4);
        expect(ids.filter((id) => status(id)?.failure === "busy")).toHaveLength(1);
      }, { timeout: 90_000 });
      lifetime.abort();
      const shutdown = setup.shutdown().then(closed);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(run.mock.calls.every(([, , options]) => options.signal?.aborted)).toBe(true);
      expect(closed).not.toHaveBeenCalled();
      cleanup.release();
      await shutdown;
    } finally {
      cleanup.release();
      await creations;
    }
    expect(ids.filter((id) => status(id)?.failure === "interrupted")).toHaveLength(4);
    const busy = ids.find((id) => status(id)?.failure === "busy")!;
    expect(status(busy)?.attempt).toBe(0);
    await expect(setup.resolve({ ...ticket(busy), decision: "retry" })).rejects.toThrow(/closed/);
    await setup.shutdown();
    expect(run).toHaveBeenCalledTimes(4);
    expect(onWorktreeReady).not.toHaveBeenCalled();
  });

  it("retains a cleanup failure that settles between lifetime abort and the shutdown drain", async () => {
    const { create, setup, status, trust, lifetime } = await fixture();
    await trust();
    const run = vi.spyOn(restricted, "runRestrictedCli").mockImplementation(async (_file, _args, options) => {
      await new Promise<void>((resolve) => options.signal!.addEventListener("abort", () => resolve(), { once: true }));
      throw new restricted.RestrictedCliError("cleanup", "private diagnostic");
    });
    const id = randomUUID();
    const creation = create(id).catch((error: unknown) => error);
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce(), { timeout: 25_000 });
    lifetime.abort();
    expect(await creation).toBeInstanceOf(WorktreeSetupCleanupError);
    expect(status(id)?.failure).toBe("cleanup");
    await expect(setup.shutdown()).rejects.toBeInstanceOf(WorktreeSetupCleanupError);
    await expect(setup.shutdown()).rejects.toBeInstanceOf(WorktreeSetupCleanupError);
  });

  it("limits output, keeps diagnostics private and applies the runtime time limit", async () => {
    const { create, trust, setup, status, ticket, store } = await fixture("process.stdout.write('private'.repeat(160000)); setTimeout(()=>{}, 30000)");
    await trust();
    const id = randomUUID();
    await expect(create(id)).rejects.toThrow(/1 MB/);
    expect(status(id)?.failure).toBe("output-limit");
    const run = vi.spyOn(restricted, "runRestrictedCli")
      .mockRejectedValueOnce(new restricted.RestrictedCliError("timeout", "private"));
    await expect(setup.resolve({ ...ticket(id), decision: "retry" })).rejects.toThrow(/five-minute/);
    expect(run).toHaveBeenCalledWith(realpathSync.native(process.execPath), expect.any(Array), expect.objectContaining({
      timeoutMs: 300_000, maxOutputBytes: 1_048_576, cwd: store.conversation(id).worktreePath, signal: expect.any(AbortSignal),
    }));
    expect(status(id)).toMatchObject({ attempt: 2, failure: "timeout" });
    expect(JSON.stringify(status(id))).not.toContain("private");
  });

  it("announces removal of a provisional chat and allows its draft to retry after an initial commit", async () => {
    const { workspace, trust, store, projectId, create, broadcastSnapshot } = await fixture();
    await trust();
    const id = randomUUID();
    const visible: boolean[] = [];
    broadcastSnapshot.mockImplementation(() => {
      visible.push(store.projectConversations(projectId).some((chat) => chat.id === id));
    });
    execFileSync("git", ["checkout", "-q", "--orphan", "new-project"], { cwd: workspace });
    await expect(create(id)).rejects.toThrow(/starting revision/u);
    expect(visible).toContain(true);
    expect(visible.at(-1)).toBe(false);
    expect(store.projectConversations(projectId)).toHaveLength(0);
    execFileSync("git", ["commit", "-m", "Initial commit"], { cwd: workspace });
    const chat = await create(id);
    expect(chat.id).toBe(id);
    expect(readFileSync(join(chat.worktreePath!, "prepared"), "utf8")).toBe("1");
  });

  it("prepares both adopted Duo worktrees before either side queues", async () => {
    const { trust, store, setup, dataDirectory, payload, providers, backendProfileController, workspaceRuns } = await fixture();
    await trust();
    const queuePair = vi.fn((_id: string, sides: { conversationId: string }[]) => sides.map(({ conversationId }) => {
      expect(readFileSync(join(store.conversationPath(conversationId), "prepared"), "utf8")).toBe("1");
      return { turn: { id: randomUUID() } };
    }));
    const duo = new DuoLaunchCoordinator(store, providers, backendProfileController, { queuePair } as never,
      dataDirectory, () => [{ id: "codex", canRun: true }] as never, { workspaceRuns, setup });
    const side = { ...payload, accessMode: "supervised", interactionMode: "build", activate: false } as const;
    await duo.prepare({ launchId: randomUUID(), prompt: "Compare", sides: [side, { ...side, title: "Right" }] });
    expect(queuePair).toHaveBeenCalledOnce();
  });

  it("cancels a Duo between adoption and setup without starting either action", async () => {
    const { duo, input, store, queuePair, status } = await duoFixture();
    const run = vi.spyOn(restricted, "runRestrictedCli");
    const create = store.createDuoConversations.bind(store);
    let cancellation!: ReturnType<DuoLaunchCoordinator["cancel"]>;
    vi.spyOn(store, "createDuoConversations").mockImplementation((...args) => {
      const conversations = create(...args);
      cancellation = duo.cancel(input.launchId);
      return conversations;
    });
    await expect(duo.prepare(input)).rejects.toThrow(/cancelled/);
    await expect(cancellation).resolves.toMatchObject({ state: "cancelled", comparison: { state: "cancelled" } });
    for (const { conversationId } of duo.status(input.launchId).sides) {
      expect(status(conversationId!)).toMatchObject({ state: "failed", failure: "cancelled", attempt: 0 });
    }
    expect(run).not.toHaveBeenCalled();
    expect(queuePair).not.toHaveBeenCalled();
    expect(duo.status(input.launchId).setupRecovery).toBeUndefined();
  });

  it.each([false, true])("releases the Duo source and prioritizes sibling cleanup failure (cancel %s)", async (cancel) => {
    const { duo, input, workspaceRuns, workspace, store, status, queuePair } = await duoFixture();
    const cleanup = gate();
    const run = vi.spyOn(restricted, "runRestrictedCli").mockImplementation(async (_file, _args, options) => {
      await cleanup.waiting;
      const second = basename(options.cwd) === store.pairedLaunch(input.launchId).sides[1].conversationId;
      throw new restricted.RestrictedCliError(second ? "cleanup" : "failed", "private diagnostic");
    });
    const preparing = duo.prepare(input).catch((error: unknown) => error);
    let cancellation: ReturnType<DuoLaunchCoordinator["cancel"]> | undefined;
    const stopped = vi.fn();
    try {
      await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2), { timeout: 35_000 });
      const mutation = vi.fn(async () => undefined);
      const serialized = workspaceRuns.serializeRepositoryMutation(workspace, mutation);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(mutation).toHaveBeenCalledOnce();
      await serialized;
      if (cancel) {
        cancellation = duo.cancel(input.launchId).finally(stopped);
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(stopped).not.toHaveBeenCalled();
        expect(run.mock.calls.every(([, , options]) => options.signal?.aborted)).toBe(true);
      }
    } finally { cleanup.release(); }
    expect(await preparing).toBeInstanceOf(WorktreeSetupCleanupError);
    const failed = cancellation ? await cancellation : duo.status(input.launchId);
    expect(failed).toMatchObject({ state: "failed", cancelRequested: cancel, comparison: { state: "cancelled" } });
    expect(failed.error).toContain("could not confirm");
    expect(failed.error).not.toContain("private diagnostic");
    expect(failed.setupRecovery).toBe(cancel ? undefined : "waiting");
    expect(status(failed.sides[0].conversationId!)?.failure).toBe(cancel ? "cancelled" : "failed");
    expect(status(failed.sides[1].conversationId!)?.failure).toBe("cleanup");
    expect(queuePair).not.toHaveBeenCalled();
  });

  it.each(["retry", "skip", "update"] as const)("resumes the original Duo exactly once after explicit %s", async (decision) => {
    const { duo, coordinator, input, store, setup, status, ticket, queuePair, setActions, action, trust } = await duoFixture();
    const run = vi.spyOn(restricted, "runRestrictedCli").mockResolvedValue({ stdout: "", stderr: "" })
      .mockRejectedValueOnce(new restricted.RestrictedCliError("failed", "private diagnostic"));
    await expect(duo.prepare(input)).rejects.toThrow(/unsuccessfully/);
    const paused = duo.status(input.launchId);
    expect(paused).toMatchObject({
      state: "failed", setupRecovery: "waiting", comparison: { state: "cancelled" },
      sides: [{ turnId: null }, { turnId: null }],
    });
    const ids = paused.sides.map(({ conversationId }) => conversationId!);
    const blocked = ids.find((id) => status(id)?.state === "failed")!;
    const paths = ids.map((id) => store.conversation(id).worktreePath);
    expect(ids.every((id) => !store.hasConversationMessages(id))).toBe(true);
    expect(JSON.stringify(paused)).not.toContain(input.prompt);
    expect(() => store.assertDuoComparisonTurnAllowed(paused.comparison!.conversationId!)).not.toThrow();
    await expect(duo.prepare(input)).rejects.toThrow(/paused Duo chat/);
    expect((await duo.dispatch(input.launchId)).state).toBe("failed");
    if (decision !== "retry") setActions([{ ...action, args: ["--changed"] }]);
    if (decision === "update") {
      const previous = ticket(blocked);
      const approval = await trust();
      expect(approval.digest).not.toBe(previous.digest);
      await setup.resolve({ ...previous, decision, approvedDigest: approval.digest });
    } else await setup.resolve({ ...ticket(blocked), decision });
    expect(queuePair).not.toHaveBeenCalled();
    expect(duo.status(input.launchId).setupRecovery).toBe("ready");
    const reopened = coordinator();
    expect(reopened.status(input.launchId).setupRecovery).toBeUndefined();
    await expect(reopened.prepare(input)).rejects.toThrow();
    await expect(duo.prepare({ ...input, prompt: "Different prompt" })).rejects.toThrow(/changed/);
    const preparing = duo.prepare(input);
    expect(duo.prepare(input)).toBe(preparing);
    await expect(duo.prepare({ ...input, comparison: undefined })).rejects.toThrow(/different request/);
    const prepared = await preparing;
    expect(prepared.sides.map(({ conversationId }) => conversationId)).toEqual(ids);
    expect(ids.map((id) => store.conversationPath(id))).toEqual(paths);
    expect(store.projectConversations(input.sides[0].projectId)).toHaveLength(3);
    expect(queuePair).toHaveBeenCalledOnce();
    expect(queuePair.mock.calls[0]![1].map(({ content }) => content)).toEqual([input.prompt, input.prompt]);
    expect(run).toHaveBeenCalledTimes(decision === "skip" ? 2 : 3);
    expect(duo.status(input.launchId)).toMatchObject({
      state: "prepared", error: null, comparison: { state: "waiting", conversationId: paused.comparison!.conversationId },
    });
    expect(() => store.assertDuoComparisonTurnAllowed(paused.comparison!.conversationId!)).toThrow(/reserved/);
    await expect(duo.prepare(input)).resolves.toEqual(prepared);
    expect(queuePair).toHaveBeenCalledOnce();
  });

  it("hides paused Duo recovery after chat changes and drops it on cancellation", async () => {
    const { duo, input, store, setup, ticket, queuePair } = await duoFixture();
    const run = vi.spyOn(restricted, "runRestrictedCli").mockRejectedValue(new restricted.RestrictedCliError("failed", "private"));
    await expect(duo.prepare(input)).rejects.toThrow(/unsuccessfully/);
    const ids = duo.status(input.launchId).sides.map(({ conversationId }) => conversationId!);
    for (const id of ids) await setup.resolve({ ...ticket(id), decision: "skip" });
    store.updateConversation(ids[0]!, { accessMode: "full" });
    expect(duo.status(input.launchId).setupRecovery).toBeUndefined();
    store.updateConversation(ids[0]!, { accessMode: "supervised" });
    expect(duo.status(input.launchId).setupRecovery).toBe("ready");
    await duo.cancel(input.launchId);
    await expect(duo.prepare(input)).rejects.toThrow();
    expect(duo.status(input.launchId).setupRecovery).toBeUndefined();
    expect(run).toHaveBeenCalledTimes(2);
    expect(queuePair).not.toHaveBeenCalled();
  });

  it("resumes a Duo with one paused checkout and one local chat without a judge", async () => {
    const { duo, input, store, setup, status, ticket, queuePair, inspect, workspace } = await duoFixture();
    input.sides[1] = { ...input.sides[1], useWorktree: false };
    delete input.comparison;
    const run = vi.spyOn(restricted, "runRestrictedCli").mockRejectedValue(new restricted.RestrictedCliError("failed", "private"));
    await expect(duo.prepare(input)).rejects.toThrow(/unsuccessfully/);
    const paused = duo.status(input.launchId);
    const [left, right] = paused.sides;
    expect(paused.setupRecovery).toBe("waiting");
    expect(paused.comparison).toBeUndefined();
    expect(status(left.conversationId!)?.state).toBe("failed");
    expect(status(right.conversationId!)).toBeUndefined();
    expect(store.conversationPath(right.conversationId!)).toBe(workspace);
    await setup.resolve({ ...ticket(left.conversationId!), decision: "skip" });
    expect(duo.status(input.launchId).setupRecovery).toBe("ready");
    inspect.mockClear();
    const prepared = await duo.prepare(input);
    expect(prepared.sides.map((side) => side.conversationId)).toEqual([left.conversationId, right.conversationId]);
    expect(prepared.comparison).toBeUndefined();
    expect(inspect).toHaveBeenCalledOnce();
    expect(queuePair).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledOnce();
  });

  it.each(["checkout", "route", "chat"] as const)("retires a paused Duo on a verified %s mismatch", async (change) => {
    const { duo, input, store, setup, ticket, queuePair, inspect, validateSelection, readiness } = await duoFixture();
    const run = vi.spyOn(restricted, "runRestrictedCli").mockRejectedValue(new restricted.RestrictedCliError("failed", "private"));
    await expect(duo.prepare(input)).rejects.toThrow(/unsuccessfully/);
    const ids = duo.status(input.launchId).sides.map(({ conversationId }) => conversationId!);
    for (const id of ids) await setup.resolve({ ...ticket(id), decision: "skip" });
    inspect.mockClear();
    for (let poll = 0; poll < 3; poll++) expect(duo.status(input.launchId).setupRecovery).toBe("ready");
    expect(inspect).not.toHaveBeenCalled();
    if (change === "route") {
      readiness.mockResolvedValueOnce({ ready: false });
      await expect(duo.prepare(input)).rejects.toThrow(/selected model backend is unavailable/);
      expect(duo.status(input.launchId).setupRecovery).toBe("ready");
      validateSelection.mockImplementationOnce((selection) => ({ ...selection, modelId: "another-model" }));
    } else if (change === "checkout") {
      inspect.mockResolvedValueOnce({ state: "conflict" });
    } else {
      store.updateConversation(ids[1]!, { accessMode: "full" });
    }
    await expect(duo.prepare(input)).rejects.toThrow(/changed/);
    if (change === "chat") store.updateConversation(ids[1]!, { accessMode: "supervised" });
    const failed = duo.status(input.launchId);
    expect(failed.state).toBe("failed");
    expect(failed.error).toContain("changed");
    expect(failed.setupRecovery).toBeUndefined();
    await expect(duo.prepare(input)).rejects.toThrow();
    expect(run).toHaveBeenCalledTimes(2);
    expect(queuePair).not.toHaveBeenCalled();
  });

  it("keeps agent-created setup opt-in, respects reduced access, and holds a failed delegated turn", async () => {
    const { store, trust, creation, providers, backendProfileController, projectId, status, testHooks } = await fixture(failsOnce);
    const conversation = store.createConversation(projectId, "Parent", { accessMode: "full", interactionMode: "build" });
    const turn = beginStoreTurn(store, conversation.id, "Coordinate").turn;
    const queue = vi.fn(({ conversationId, content }: { conversationId: string; content: string }) =>
      beginStoreTurn(store, conversationId, content));
    const manager = new AgentThreadManager({
      store, providers, backendProfileController, creation,
      turns: { queue, start: () => true, activeConversationIds: () => [conversation.id] } as never,
      providerTerminalResumes: { isActive: () => false, acquire: () => true, release: () => undefined },
      contextRequests: {} as never,
      delegation: {} as never,
      providerInfo: () => [{ id: "codex", canRun: true }] as never,
      broadcastSnapshot: vi.fn(), broadcastConversationShell: vi.fn(), broadcast: vi.fn(),
    });
    const invoke = (tool: string, args: unknown, source = { conversation, turn }) => manager.bridgeFor(source).invoke({
      tool, arguments: args, toolCallId: randomUUID(), providerThreadId: "provider-thread", providerTurnId: "provider-turn",
      signal: new AbortController().signal, requestApproval: async () => "approve",
    });
    await trust();
    const isolated = { title: "Child", prompt: "Test", workspace: { kind: "isolated" } };
    const first = await invoke("inertia_create_conversation", isolated);
    expect(first.success, first.text).toBe(true);
    await trust(true);
    const second = await invoke("inertia_create_conversation", { ...isolated, accessMode: "supervised" });
    expect(second.success, second.text).toBe(true);
    const planning = await invoke("inertia_create_conversation", { ...isolated, interactionMode: "plan" });
    expect(planning.success, planning.text).toBe(true);
    expect(queue).toHaveBeenCalledTimes(3);
    for (const [{ conversationId }] of queue.mock.calls) {
      expect(existsSync(join(store.conversationPath(conversationId), "prepared"))).toBe(false);
    }
    const result = await invoke("inertia_delegate_task", { task: "Test", isolation: "worktree" });
    expect(result.success).toBe(false);
    expect(queue).toHaveBeenCalledTimes(3);
    const blocked = store.projectConversations(projectId).find((child) => status(child.id)?.state === "failed");
    expect(blocked, result.text).toBeDefined();
    expect(readFileSync(join(blocked!.worktreePath!, "prepared"), "utf8")).toBe("1");
    const other = store.createConversation(projectId, "Other", { accessMode: "full", interactionMode: "build" });
    const otherTurn = beginStoreTurn(store, other.id, "Coordinate").turn;
    testHooks.afterIsolatedWorktreeCreate = () => { store.updateConversation(other.id, { accessMode: "supervised" }); };
    const revoked = await invoke("inertia_create_conversation", isolated, { conversation: other, turn: otherTurn });
    expect(revoked.success).toBe(false);
    expect(queue).toHaveBeenCalledTimes(3);
    const changed = store.projectConversations(projectId).find((child) => status(child.id)?.failure === "changed");
    expect(changed, revoked.text).toBeDefined();
    expect(existsSync(join(changed!.worktreePath!, "prepared"))).toBe(false);
  });
});
