import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import type { UpsertSubagentTraceInput } from "../../src/server/persistence/types";
import { providerNativeModelSelection } from "../../src/shared/model-routing";

const directories: string[] = [];
const stores: RuntimeStore[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await Promise.all(directories.splice(0).map((directory) =>
    rm(directory, { recursive: true, force: true })));
});

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "inertia-subagent-linking-"));
  directories.push(directory);
  const workspacePath = join(directory, "workspace");
  await mkdir(workspacePath);
  const store = new RuntimeStore(join(directory, "inertia.sqlite"), workspacePath, {
    recoverInterruptedRuns: false,
  });
  stores.push(store);
  const project = store.createProject("Linking", workspacePath);
  const conversation = store.createConversation(project.id, "Delegated work", {
    modelSelection: providerNativeModelSelection({ providerId: "claude", modelId: "provider-default" }),
  });
  const begin = (runId: string) => store.beginAgentTurn({
    conversationId: conversation.id,
    runId,
    content: "Delegate the work.",
    providerId: "claude",
    modelSelection: conversation.modelSelection,
    reasoningEffort: "",
    interactionMode: "build",
    accessMode: "supervised",
    configurationRevision: conversation.modelSelection.backendConfigurationRevision,
    association: "authoritative",
  }).turn;
  const report = (
    turn: { id: string; runId: string },
    sequence: number,
    overrides: Partial<UpsertSubagentTraceInput>,
  ) => store.upsertSubagentTrace({
    conversationId: conversation.id,
    runId: turn.runId,
    turnId: turn.id,
    providerId: "claude",
    providerTaskId: null,
    providerAgentId: null,
    parentProviderAgentId: null,
    parentProviderToolUseId: null,
    providerToolUseId: null,
    providerRole: null,
    providerName: null,
    status: "running",
    isLive: true,
    description: null,
    progress: null,
    result: null,
    sequence,
    ...overrides,
  })?.trace;
  const parentOf = (traceId: string) => store.conversationDetail(conversation.id)?.subagents
    .find((trace) => trace.id === traceId)?.parentTraceId;
  return { store, conversation, workspacePath, begin, report, parentOf };
}

describe("subagent trace parent linking", () => {
  it("links a child to a parent that was already reported, by agent id or by tool use id", async () => {
    const { begin, report } = await fixture();
    const turn = begin("run-linking");
    const parent = report(turn, 1, { providerAgentId: "parent", providerToolUseId: "spawn-parent" });
    const byAgent = report(turn, 2, { providerAgentId: "child-a", parentProviderAgentId: "parent" });
    const byToolUse = report(turn, 3, {
      providerAgentId: "child-b",
      parentProviderToolUseId: "spawn-parent",
    });

    expect(parent?.parentTraceId).toBeNull();
    expect(byAgent?.parentTraceId).toBe(parent?.id);
    expect(byToolUse?.parentTraceId).toBe(parent?.id);
  });

  it("links children that were reported before their parent", async () => {
    const { begin, report, parentOf } = await fixture();
    const turn = begin("run-linking");
    const byAgent = report(turn, 1, { providerAgentId: "child-a", parentProviderAgentId: "parent" });
    const byToolUse = report(turn, 2, {
      providerAgentId: "child-b",
      parentProviderToolUseId: "spawn-parent",
    });
    const unrelated = report(turn, 3, { providerAgentId: "child-c", parentProviderAgentId: "other" });
    expect(byAgent?.parentTraceId).toBeNull();
    expect(byToolUse?.parentTraceId).toBeNull();

    const parent = report(turn, 4, { providerAgentId: "parent" });
    expect(parentOf(byAgent!.id)).toBe(parent?.id);
    expect(parentOf(byToolUse!.id)).toBeNull();
    expect(parentOf(unrelated!.id)).toBeNull();

    report(turn, 5, { providerAgentId: "parent", providerToolUseId: "spawn-parent" });
    expect(parentOf(byToolUse!.id)).toBe(parent?.id);
    expect(parentOf(unrelated!.id)).toBeNull();
    expect(parentOf(parent!.id)).toBeNull();
  });

  it("finds a task by its tool use id when the provider has not named the agent yet", async () => {
    const { begin, report, store, conversation } = await fixture();
    const turn = begin("run-linking");
    const started = report(turn, 1, { providerTaskId: "task-1", providerToolUseId: "spawn-1" });
    const named = report(turn, 2, {
      providerAgentId: "agent-1",
      providerToolUseId: "spawn-1",
      progress: "Reading files",
    });

    expect(named?.id).toBe(started?.id);
    expect(named).toMatchObject({ providerTaskId: "task-1", providerAgentId: "agent-1" });
    expect(store.conversationDetail(conversation.id)?.subagents).toHaveLength(1);
  });

  it("never links across turns of the same chat", async () => {
    const { begin, report, parentOf } = await fixture();
    const earlier = begin("run-earlier");
    const earlierChild = report(earlier, 1, {
      providerAgentId: "child",
      parentProviderAgentId: "parent",
      parentProviderToolUseId: "spawn-parent",
    });
    const earlierParent = report(earlier, 2, {
      providerAgentId: "parent",
      providerToolUseId: "spawn-parent",
    });
    const later = begin("run-later");
    const laterChild = report(later, 1, {
      providerAgentId: "child",
      parentProviderToolUseId: "spawn-parent",
    });
    const laterParent = report(later, 2, {
      providerAgentId: "parent",
      providerToolUseId: "spawn-parent",
    });

    expect(laterParent?.id).not.toBe(earlierParent?.id);
    expect(laterChild?.id).not.toBe(earlierChild?.id);
    expect(parentOf(earlierChild!.id)).toBe(earlierParent?.id);
    expect(parentOf(laterChild!.id)).toBe(laterParent?.id);
  });
});

describe("subagent trace workspace redaction", () => {
  it("redacts the stored checkout path without requiring the folder to exist", async () => {
    const { begin, report, workspacePath } = await fixture();
    const turn = begin("run-redaction");
    const first = report(turn, 1, {
      providerAgentId: "child",
      description: `Review ${workspacePath}/src/index.ts`,
    });
    expect(first?.description).toBe("Review <workspace>/src/index.ts");

    await rm(workspacePath, { recursive: true, force: true });
    const second = report(turn, 2, {
      providerAgentId: "child",
      progress: `Editing ${workspacePath}/src/index.ts`,
      result: `Wrote ${workspacePath}/notes.md`,
      status: "completed",
      isLive: false,
    });

    expect(second).toMatchObject({
      id: first?.id,
      status: "completed",
      progress: "Editing <workspace>/src/index.ts",
      result: "Wrote <workspace>/notes.md",
    });
  });
});
