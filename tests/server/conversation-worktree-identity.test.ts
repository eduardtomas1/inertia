import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { ClientCommand } from "../../src/shared/contracts";
import {
  modelSelectionSchema,
  providerNativeModelSelection,
} from "../../src/shared/model-routing";
import {
  createConversationCommandHandler,
  type ConversationCommandDependencies,
} from "../../src/server/runtime/commands/conversation-commands";

const projectId = "11111111-1111-4111-8111-111111111111";
const conversationId = "22222222-2222-4222-8222-222222222222";
const temporaryDirectories: string[] = [];

function git(cwd: string, globalConfig: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: globalConfig,
      GIT_CONFIG_NOSYSTEM: "1",
    },
  }).trim();
}

function conversationWorktreeRepositoryFixture() {
  let ownsWorktree = false;
  const finishPreflight = vi.fn();
  return {
    guardPreflight: vi.fn(() => finishPreflight),
    finishPreflight,
    beginCreation: vi.fn(() => {
      ownsWorktree = true;
    }),
    get: vi.fn(() => ownsWorktree ? { ownsWorktree: true } : null),
    recordCreation: vi.fn(() => {
      ownsWorktree = true;
    }),
    rejectCreation: vi.fn(() => {
      ownsWorktree = false;
    }),
  };
}

function linkedWorkspace(): {
  data: string;
  globalConfig: string;
  gitDirectory: string;
  replacement: string;
  replacementCommonDirectory: string;
  source: string;
  workspace: string;
} {
  const root = mkdtempSync(join(tmpdir(), "inertia-conversation-worktree-"));
  temporaryDirectories.push(root);
  const source = join(root, "source");
  const workspace = join(root, "workspace");
  const replacement = join(root, "replacement");
  const data = join(root, "data");
  const globalConfig = join(root, "empty.gitconfig");
  writeFileSync(globalConfig, "");
  mkdirSync(source);
  mkdirSync(replacement);
  git(source, globalConfig, "init", "-q", "--initial-branch=main");
  git(source, globalConfig, "config", "user.name", "Inertia Tests");
  git(source, globalConfig, "config", "user.email", "tests@inertia.invalid");
  git(source, globalConfig, "commit", "--allow-empty", "-m", "Initial");
  git(
    source,
    globalConfig,
    "worktree",
    "add",
    "-q",
    "-b",
    "linked",
    workspace,
  );
  git(replacement, globalConfig, "init", "-q", "--initial-branch=main");
  git(replacement, globalConfig, "config", "user.name", "Inertia Tests");
  git(
    replacement,
    globalConfig,
    "config",
    "user.email",
    "tests@inertia.invalid",
  );
  git(
    replacement,
    globalConfig,
    "commit",
    "--allow-empty",
    "-m",
    "Replacement",
  );
  return {
    data,
    globalConfig,
    gitDirectory: git(
      workspace,
      globalConfig,
      "rev-parse",
      "--path-format=absolute",
      "--git-dir",
    ),
    replacement,
    replacementCommonDirectory: git(
      replacement,
      globalConfig,
      "rev-parse",
      "--path-format=absolute",
      "--git-common-dir",
    ),
    source,
    workspace,
  };
}

afterEach(() => {
  for (const path of temporaryDirectories.splice(0)) {
    rmSync(path, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

describe("conversation isolated-worktree source identity", () => {
  it("rejects a queued linked-root common-directory replacement before mutation", async () => {
    const fixture = linkedWorkspace();
    const conversationWorktrees = conversationWorktreeRepositoryFixture();
    const deleteConversation = vi.fn();
    const trackSourceControl = vi.fn(async (
      _label: string,
      _projectId: string,
      _conversationId: string | undefined,
      _cwd: string,
      _requestId: string,
      operation: () => Promise<unknown>,
    ) => {
      expect(conversationWorktrees.finishPreflight).not.toHaveBeenCalled();
      writeFileSync(
        join(fixture.gitDirectory, "commondir"),
        `${fixture.replacementCommonDirectory}\n`,
      );
      return await operation();
    });
    const createConversation = vi.fn(() => ({ id: conversationId }));
    const dependencies = {
      store: {
        settings: vi.fn(() => ({
          defaultProvider: "codex",
          defaultModel: "gpt-test",
          defaultReasoningEffort: "high",
        })),
        project: vi.fn(() => ({ id: projectId })),
        projectPath: vi.fn(() => fixture.workspace),
        createConversation,
        conversationWorktrees,
        deleteConversation,
      },
      providers: {
        resolveModelRoute: vi.fn(() => ({ providerId: "codex" })),
      },
      backendProfileController: {
        validateSelection: vi.fn((selection: unknown) => selection),
      },
      workspaceRuns: { trackSourceControl },
      dataDirectory: fixture.data,
      broadcastSnapshot: vi.fn(),
      send: vi.fn(),
    } as unknown as ConversationCommandDependencies;
    const command: Extract<ClientCommand, { type: "conversation.create" }> = {
      type: "conversation.create",
      requestId: "33333333-3333-4333-8333-333333333333",
      payload: {
        projectId,
        title: "Redirect-safe isolated chat",
        modelSelection: modelSelectionSchema.parse(providerNativeModelSelection({
          providerId: "codex",
          modelId: "gpt-test",
          alias: "GPT Test",
          reasoningEffort: "high",
        })),
        interactionMode: "build",
        accessMode: "supervised",
        useWorktree: true,
      },
    };

    await expect(createConversationCommandHandler(dependencies)(
      {} as never,
      command,
    )).rejects.toThrow(/repository changed while its isolated worktree/iu);

    expect(trackSourceControl).toHaveBeenCalledOnce();
    expect(conversationWorktrees.guardPreflight).toHaveBeenCalledWith(conversationId);
    expect(conversationWorktrees.finishPreflight).toHaveBeenCalled();
    expect(createConversation).toHaveBeenCalledOnce();
    expect(deleteConversation).toHaveBeenCalledWith(conversationId);
    expect(existsSync(join(fixture.data, "worktrees", conversationId)))
      .toBe(false);
    expect(git(
      fixture.source,
      fixture.globalConfig,
      "branch",
      "--list",
      "inertia/*",
    )).toBe("");
    expect(git(
      fixture.replacement,
      fixture.globalConfig,
      "branch",
      "--list",
      "inertia/*",
    ))
      .toBe("");
    expect(dependencies.send).not.toHaveBeenCalled();
  });

  it("retains a durable conversation receipt when source metadata changes after creation", async () => {
    const fixture = linkedWorkspace();
    const conversationWorktrees = conversationWorktreeRepositoryFixture();
    const deleteConversation = vi.fn();
    const updateConversation = vi.fn((
      _id: string,
      _update: { branch?: string | null; worktreePath?: string | null },
    ) => ({ id: conversationId }));
    const broadcastSnapshot = vi.fn();
    const dependencies = {
      store: {
        settings: vi.fn(() => ({
          defaultProvider: "codex",
          defaultModel: "gpt-test",
          defaultReasoningEffort: "high",
        })),
        project: vi.fn(() => ({ id: projectId })),
        projectPath: vi.fn(() => fixture.workspace),
        createConversation: vi.fn(() => ({ id: conversationId })),
        conversationWorktrees,
        updateConversation,
        deleteConversation,
      },
      providers: {
        resolveModelRoute: vi.fn(() => ({ providerId: "codex" })),
      },
      backendProfileController: {
        validateSelection: vi.fn((selection: unknown) => selection),
      },
      workspaceRuns: {
        trackSourceControl: vi.fn(async (
          _label: string,
          _projectId: string,
          _conversationId: string | undefined,
          _cwd: string,
          _requestId: string,
          operation: () => Promise<unknown>,
        ) => await operation()),
      },
      dataDirectory: fixture.data,
      broadcastSnapshot,
      send: vi.fn(),
      testHooks: {
        afterIsolatedWorktreeCreate: () => {
          expect(conversationWorktrees.finishPreflight).toHaveBeenCalled();
          writeFileSync(
            join(fixture.gitDirectory, "commondir"),
            `${fixture.replacementCommonDirectory}\n`,
          );
        },
      },
    } as unknown as ConversationCommandDependencies;
    const command: Extract<ClientCommand, { type: "conversation.create" }> = {
      type: "conversation.create",
      requestId: "44444444-4444-4444-8444-444444444444",
      payload: {
        projectId,
        title: "Recoverable isolated chat",
        modelSelection: modelSelectionSchema.parse(providerNativeModelSelection({
          providerId: "codex",
          modelId: "gpt-test",
          alias: "GPT Test",
          reasoningEffort: "high",
        })),
        interactionMode: "build",
        accessMode: "supervised",
        useWorktree: true,
      },
    };

    await expect(createConversationCommandHandler(dependencies)(
      {} as never,
      command,
    )).rejects.toThrow(/repository changed while its isolated worktree/iu);

    const target = join(fixture.data, "worktrees", conversationId);
    expect(deleteConversation).not.toHaveBeenCalled();
    expect(updateConversation).toHaveBeenLastCalledWith(conversationId, {
      worktreePath: expect.any(String),
      branch: `inertia/${conversationId.slice(0, 8)}`,
    });
    const retainedPath = updateConversation.mock.lastCall?.[1]?.worktreePath;
    expect(typeof retainedPath).toBe("string");
    expect(realpathSync.native(retainedPath as string))
      .toBe(realpathSync.native(target));
    expect(existsSync(target)).toBe(true);
    expect(git(
      fixture.source,
      fixture.globalConfig,
      "rev-parse",
      "--verify",
      `inertia/${conversationId.slice(0, 8)}`,
    )).toMatch(/^[0-9a-f]{40,64}$/u);
    expect(git(
      fixture.replacement,
      fixture.globalConfig,
      "branch",
      "--list",
      "inertia/*",
    ))
      .toBe("");
    expect(broadcastSnapshot).toHaveBeenCalledOnce();
    expect(dependencies.send).not.toHaveBeenCalled();
  });
});
