import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { RuntimeStore } from "../../src/server/database";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    rm(directory, { recursive: true, force: true })));
});

describe("checkpoint rollback", () => {
  it("keeps an unassociated checkpoint unbound until associated with its owning turn", async () => {
    const directory = await mkdtemp(join(tmpdir(), "inertia-checkpoint-rollback-"));
    temporaryDirectories.push(directory);
    const workspace = join(directory, "workspace");
    await mkdir(workspace);
    const store = new RuntimeStore(join(directory, "inertia.sqlite"), workspace);
    const project = store.createProject("Checkpoint rollback", workspace);
    const conversation = store.createConversation(project.id, "Target");
    const other = store.createConversation(project.id, "Other");
    const checkpoint = store.addCheckpoint({
      conversationId: conversation.id,
      ref: "refs/inertia/checkpoints/unassociated",
      label: "Unassociated checkpoint",
      turnIndex: 1,
      filesChanged: 1,
      insertions: 1,
      deletions: 0,
    });

    expect(store.checkpoint(checkpoint.id).turnId).toBeNull();
    const requestedAt = "2026-08-02T10:00:00.000Z";
    const { turn: otherTurn } = store.beginAgentTurn({
      conversationId: other.id,
      runId: "run-other",
      providerId: "codex",
      harnessId: "codex-app-server",
      backendProfileId: "codex-local",
      model: "gpt-5.4",
      reasoningEffort: "",
      interactionMode: "build",
      accessMode: "supervised",
      requestedAt,
      configurationRevision: 0,
      association: "inferred",
      content: "other",
    });
    expect(() => store.associateCheckpointWithTurn(checkpoint.id, other.id, otherTurn.runId, otherTurn.id))
      .toThrow("Checkpoint not found.");
    const { turn } = store.beginAgentTurn({
      conversationId: conversation.id,
      runId: "run-target",
      providerId: "codex",
      harnessId: "codex-app-server",
      backendProfileId: "codex-local",
      model: "gpt-5.4",
      reasoningEffort: "",
      interactionMode: "build",
      accessMode: "supervised",
      requestedAt,
      configurationRevision: 0,
      association: "inferred",
      content: "target",
    });
    expect(store.associateCheckpointWithTurn(checkpoint.id, conversation.id, turn.runId, turn.id).turnId)
      .toBe(turn.id);
    expect(store.checkpoint(checkpoint.id).turnId).toBe(turn.id);
    store.close();
  });
});
