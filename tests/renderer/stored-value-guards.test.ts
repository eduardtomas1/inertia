import { describe, expect, it } from "vitest";

import { parsePersistedDraftPayload } from "../../src/renderer/src/utils/draftConversationPersistence";
import { conversationCreatePayloadSchema } from "../../src/shared/contracts/client-command/conversation-create";
import {
  isModelSelection,
  modelSelectionSchema,
  type ModelSelection,
} from "../../src/shared/model-routing";
import { snapshotSourceSchema } from "../../src/shared/snapshot-schemas";
import { SNAPSHOT_MAX_NODES } from "../../src/shared/snapshot-limits";
import { isSnapshotSource, type SnapshotSource } from "../../src/shared/snapshots";

const modelSelection: ModelSelection = {
  harnessId: "codex-app-server",
  backendProfileId: "builtin:openai",
  backendProfileDisplayName: "OpenAI",
  modelId: "model-a",
  alias: "Model A",
  reasoningEffort: "high",
  contextWindowOverride: 200_000,
  providerOptions: { fastMode: "priority", nested: { depth: [1, true, null] } },
  capabilities: [{ id: "tools", state: "verified", provenance: "probe", detail: "Checked" }],
  backendConfigurationRevision: 1,
};

const draftPayload = {
  projectId: "22222222-2222-4222-8222-222222222222",
  draftConversationId: "33333333-3333-4333-8333-333333333333",
  title: "New chat",
  providerId: "codex",
  modelSelection,
  model: "model-a",
  reasoningEffort: "high",
  interactionMode: "build",
  accessMode: "supervised",
  activate: true,
  useWorktree: false,
  branch: "main",
  worktreePath: "/work/tree",
  group: { id: "group-1", name: "Release" },
};

const snapshot: SnapshotSource = {
  appName: "Notes",
  windowTitle: "Today",
  capturedAt: "2026-12-27T10:00:00.000Z",
  width: 1_280,
  height: 720,
  accessibility: {
    format: "element-tree",
    coordinateSpace: "captured-image",
    truncated: false,
    nodes: [{
      depth: 1,
      role: "button",
      name: "Save",
      value: "On",
      bounds: { x: -4, y: 2.5, width: 40, height: 20 },
      redacted: false,
    }],
  },
};

const REPLACEMENTS: readonly unknown[] = [
  null,
  true,
  false,
  0,
  -1,
  1.5,
  17,
  2_049,
  40_000,
  100_000_001,
  "",
  "   ",
  " padded ",
  "two\nlines",
  "2026-12-27",
  "2026-12-27T10:00Z",
  "2026-13-40T10:00:00Z",
  "2026-02-29T10:00:00Z",
  "2028-02-29T10:00:00Z",
  "2026-12-27T24:00:00Z",
  "2026-12-27T10:00:00+02:00",
  "x".repeat(41),
  "x".repeat(81),
  "x".repeat(121),
  "x".repeat(161),
  "x".repeat(201),
  "x".repeat(256),
  "x".repeat(301),
  "x".repeat(501),
  "x".repeat(1_001),
  "x".repeat(2_001),
  "x".repeat(4_097),
  "x".repeat(40_000),
  [],
  {},
  { apiKey: "hidden" },
  [null],
];

function* variants(value: unknown, rebuild: (next: unknown) => unknown): Generator<unknown> {
  for (const replacement of REPLACEMENTS) yield rebuild(replacement);
  if (Array.isArray(value)) {
    yield rebuild(Array.from({ length: SNAPSHOT_MAX_NODES + 1 }, () => value[0]));
    for (const [index, item] of value.entries()) {
      yield* variants(item, (next) => rebuild(value.with(index, next)));
    }
    return;
  }
  if (typeof value !== "object" || value === null) return;
  yield rebuild({ ...value, unexpected: true });
  for (const [key, item] of Object.entries(value)) {
    yield rebuild(Object.fromEntries(Object.entries(value).filter(([name]) => name !== key)));
    yield* variants(item, (next) => rebuild({ ...value, [key]: next }));
  }
}

describe.each([
  ["model selection", modelSelection, isModelSelection, modelSelectionSchema],
  ["draft payload", draftPayload, (value: unknown) => parsePersistedDraftPayload(value) !== null, conversationCreatePayloadSchema],
  ["snapshot source", snapshot, isSnapshotSource, snapshotSourceSchema],
] as const)("stored %s", (_label, valid, guard, schema) => {
  it("accepts what the runtime accepts", () => {
    expect(schema.safeParse(valid).success).toBe(true);
    expect(guard(valid)).toBe(true);
  });

  it("agrees with the runtime about every damaged value", () => {
    const disagreements = [...variants(valid, (next) => next)]
      .filter((candidate) => guard(candidate) !== schema.safeParse(candidate).success)
      .map((candidate) => JSON.stringify(candidate).slice(0, 400));
    expect(disagreements).toEqual([]);
  });
});

it("reads a stored draft with the same values the runtime would send", () => {
  for (const candidate of variants(draftPayload, (next) => next)) {
    const accepted = conversationCreatePayloadSchema.safeParse(candidate);
    if (accepted.success) expect(parsePersistedDraftPayload(candidate)).toEqual(accepted.data);
  }
});
