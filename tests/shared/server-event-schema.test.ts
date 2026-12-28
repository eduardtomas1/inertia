import { describe, expect, it } from "vitest";
import {
  continuationIdentityForSelection,
  MODEL_CAPABILITY_IDS,
  providerNativeBackendProfile,
  providerNativeModelSelection,
} from "../../src/shared/model-routing";
import { conversationHasHistory } from "../../src/shared/continuation-policy";
import { defaultSettings } from "../../src/shared/contracts/app";
import { parseServerEvent } from "../../src/shared/contracts/server-event-schema";
const selection = providerNativeModelSelection({
  providerId: "codex",
  modelId: "gpt-test",
  reasoningEffort: "high",
});
const claudeSelection = providerNativeModelSelection({ providerId: "claude", modelId: "claude-test" });
const nativeBackend = providerNativeBackendProfile("codex");
const capability = {
  id: "streaming",
  state: "verified",
  provenance: "built-in",
  detail: null,
};
const checkedAt = "2030-01-01T00:00:00.000Z";
const probeCapabilities = MODEL_CAPABILITY_IDS.map((id) => ({
  id,
  state: id === "streaming" ? "verified" : "unknown",
  provenance: "probe",
  detail: null,
  checkedAt,
}));
const backendCompatibility = {
  harnessId: selection.harnessId,
  backendProfileId: nativeBackend.id,
  backendProtocol: nativeBackend.protocol,
  state: "verified",
  provenance: "built-in",
  allowsModelSwitchWithinSession: true,
  reasonCode: "native-backend",
  reason: "The native backend is supported.",
};
const backendProbe = {
  profileId: nativeBackend.id,
  backendConfigurationRevision: nativeBackend.configurationRevision,
  endpointIdentity: nativeBackend.endpointIdentity,
  protocol: nativeBackend.protocol,
  modelId: selection.modelId,
  compatibility: "protocol-compatible",
  protocolVerified: true,
  modelVerified: true,
  capabilities: probeCapabilities,
  contextWindow: {
    tokens: null,
    state: "unknown",
    provenance: "probe",
    detail: null,
    checkedAt,
  },
  failure: null,
  checkedAt,
};
const backendProfile = {
  id: nativeBackend.id,
  displayName: nativeBackend.displayName,
  harnessId: selection.harnessId,
  protocol: nativeBackend.protocol,
  authenticationMode: nativeBackend.authenticationMode,
  source: nativeBackend.source,
  enabled: true,
  configurationRevision: nativeBackend.configurationRevision,
  endpointIdentity: nativeBackend.endpointIdentity,
  preset: "native",
  baseUrl: null,
  allowInsecureLocalhost: false,
  allowPrivateNetwork: false,
  credentialGeneration: null,
  routing: { mode: "simple", primaryModelId: selection.modelId },
  capabilityHints: [capability],
  createdAt: checkedAt,
  updatedAt: checkedAt,
  routeKind: "account",
  providerId: "codex",
  endpointHost: null,
  authState: "harness-managed",
  connectionState: "connected",
  compatibility: backendCompatibility,
  latestProbe: backendProbe,
  models: [{
    id: selection.modelId,
    displayName: "GPT Test",
    contextWindowTokens: null,
    reasoningOptions: [{ value: "high", label: "High", description: "Thorough." }],
    capabilities: [capability],
    compatibility: backendCompatibility,
    latestProbe: backendProbe,
  }],
  canDelete: false,
  canDisable: false,
};
const changedFile = {
  path: "src/example.ts",
  status: "modified",
  insertions: 2,
  deletions: 1,
  untracked: false,
  staged: false,
  unstaged: true,
  indexStatus: " ",
  worktreeStatus: "M",
};
const diff = {
  patch: "diff --git a/src/example.ts b/src/example.ts\n",
  truncated: false,
  files: [changedFile],
};
const conversation = {
  id: "conversation-1",
  projectId: "project-1",
  title: "Boundary",
  providerId: "codex",
  modelSelection: selection,
  continuationIdentity: null,
  model: "gpt-test",
  reasoningEffort: "high",
  interactionMode: "build",
  accessMode: "supervised",
  status: "idle",
  attentionKind: null,
  branch: "main",
  worktreePath: null,
  providerSessionId: null,
  archivedAt: null,
  settledAt: null,
  completedAt: null,
  lastViewedAt: null,
  createdAt: "2030-01-01T00:00:00.000Z",
  updatedAt: "2030-01-01T00:00:00.000Z",
};
const conversationShell = {
  ...conversation,
  latestTurn: {
    id: "turn-1",
    runId: "run-1",
    status: "running",
    runState: {
      state: "retrying",
      providerState: "error/willRetry",
      revision: 2,
    },
    providerId: "codex",
    harnessId: selection.harnessId,
    backendProfileId: selection.backendProfileId,
    modelSelection: selection,
    continuationIdentity: continuationIdentityForSelection(selection),
    model: selection.modelId,
    reasoningEffort: "high",
    requestedAt: checkedAt,
    startedAt: checkedAt,
    completedAt: null,
    terminalReason: null,
    updatedAt: checkedAt,
  },
  pendingApproval: false,
  pendingInput: false,
};
const conversationDetail = {
  conversation,
  agentTurns: [{
    id: "turn-1",
    conversationId: conversation.id,
    runId: "run-1",
    userMessageId: "message-1",
    terminalAssistantMessageId: null,
    providerId: "codex",
    modelSelection: selection,
    continuationIdentity: continuationIdentityForSelection(selection),
    harnessId: selection.harnessId,
    backendProfileId: selection.backendProfileId,
    model: selection.modelId,
    modelAlias: null,
    reasoningEffort: "high",
    interactionMode: "build",
    accessMode: "supervised",
    providerSessionBefore: null,
    providerSessionAfter: null,
    requestedAt: conversation.createdAt,
    startedAt: conversation.createdAt,
    completedAt: null,
    suspendedDurationMs: 0,
    status: "running",
    runState: {
      state: "retrying",
      providerState: "error/willRetry",
      revision: 2,
    },
    terminalReason: null,
    checkpointId: "checkpoint-1",
    usageAtStart: null,
    usageAtCompletion: null,
    configurationRevision: selection.backendConfigurationRevision,
    association: "authoritative",
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
  }],
  turnGitArtifacts: [{
    id: "artifact-1",
    turnId: "turn-1",
    conversationId: conversation.id,
    runId: "run-1",
    repositoryIdentity: null,
    worktreeIdentity: null,
    branch: "main",
    beforeCheckpointId: null,
    beforeFingerprint: null,
    afterFingerprint: null,
    files: [{ ...changedFile, previousPath: null, binary: false }],
    insertions: 2,
    deletions: 1,
    status: "ready",
    completeness: "complete",
    patchState: "available",
    patchDigest: "sha256:patch",
    capturedAt: conversation.createdAt,
    terminalAssistantMessageId: null,
    failureReason: null,
    absenceReason: null,
  }],
  messages: [{
    id: "message-1",
    conversationId: conversation.id,
    turnId: "turn-1",
    role: "user",
    content: "Inspect this.",
    attachments: [{ id: "attachment-1", name: "note.txt", path: "/tmp/note.txt", mimeType: "text/plain", size: 4 }],
    createdAt: conversation.createdAt,
  }],
  activities: [{
    id: "activity-1",
    conversationId: conversation.id,
    runId: "run-1",
    turnId: "turn-1",
    kind: "tool",
    title: "Inspect",
    detail: null,
    status: "completed",
    createdAt: conversation.createdAt,
  }],
  subagents: [{
    id: "trace-1",
    conversationId: conversation.id,
    runId: "run-1",
    turnId: "turn-1",
    providerId: "codex",
    providerTaskId: null,
    providerAgentId: null,
    parentTraceId: null,
    parentProviderAgentId: null,
    parentProviderToolUseId: null,
    providerToolUseId: null,
    providerRole: null,
    providerName: null,
    providerStatus: null,
    status: "completed",
    isLive: false,
    description: null,
    progress: null,
    result: null,
    model: null,
    activity: null,
    usage: null,
    toolUseCount: null,
    durationMs: null,
    modelSource: null,
    taskKind: "agent",
    background: null,
    command: null,
    effort: null,
    activityId: null,
    steps: null,
    sequence: 1,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
  }],
  reasonings: [{
    id: "reasoning-1",
    conversationId: conversation.id,
    runId: "run-1",
    turnId: "turn-1",
    content: "Checked.",
    status: "completed",
    createdAt: conversation.createdAt,
  }],
  usage: [{
    conversationId: conversation.id,
    turnId: "turn-1",
    usedTokens: 10,
    totalProcessedTokens: 10,
    totalProcessedScope: "run",
    maxTokens: 100,
    inputTokens: 8,
    cachedInputTokens: 0,
    cacheWriteInputTokens: 0,
    outputTokens: 2,
    reasoningOutputTokens: 0,
    compactsAutomatically: false,
    updatedAt: conversation.updatedAt,
  }],
  plans: [{
    conversationId: conversation.id,
    runId: "run-1",
    turnId: "turn-1",
    explanation: null,
    steps: [{ step: "Inspect", status: "completed" }],
  }],
  goals: [{
    conversationId: conversation.id,
    source: "inertia-local",
    providerSessionId: null,
    objective: "Inspect safely",
    status: "active",
    tokenBudget: null,
    tokensUsed: null,
    timeUsedSeconds: null,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    synchronizedAt: null,
  }],
  checkpoints: [{
    id: "checkpoint-1",
    conversationId: conversation.id,
    turnId: "turn-1",
    ref: "refs/inertia/checkpoint",
    label: "Before",
    turnIndex: 1,
    filesChanged: 1,
    insertions: 2,
    deletions: 1,
    createdAt: conversation.createdAt,
  }],
  reviewSummaries: [{
    conversationId: conversation.id,
    fingerprint: "diff",
    providerId: "codex",
    harnessId: selection.harnessId,
    backendProfileId: selection.backendProfileId,
    model: selection.modelId,
    overall: "Looks good.",
    classifications: [],
    files: [],
    generatedAt: conversation.updatedAt,
  }],
  reviewStates: [{
    conversationId: conversation.id,
    repositoryPath: ".",
    scope: "file",
    path: "src/example.ts",
    hunkId: null,
    targetFingerprint: "file",
    reviewed: true,
    stale: false,
    updatedAt: conversation.updatedAt,
  }],
  reviewNotes: [{
    id: "note-1",
    conversationId: conversation.id,
    repositoryPath: ".",
    path: "src/example.ts",
    hunkId: null,
    lineIds: [],
    targetFingerprint: "file",
    body: "Reviewed.",
    stale: false,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
  }],
};
function event(result: Record<string, unknown>): unknown {
  return {
    type: "request.result",
    requestId: "request-1",
    result,
  };
}
const pullRequest = {
  available: true,
  remoteName: "origin",
  forge: "github",
  unavailableReason: null,
};
const gitStatus = { isRepository: true, authorityRef: "authority-1", root: "/repo",
  branch: "main", upstream: "origin/main", ahead: 0, behind: 0, hasRemote: true,
  pullRequest, files: [changedFile], insertions: 2, deletions: 1,
};
const preMergeConfidence = {
  generatedAt: checkedAt,
  state: "ready",
  unavailableReason: null,
  local: {
    branch: "feature/confidence",
    head: "a".repeat(40),
    dirty: false,
    files: [],
    filesTruncated: false,
  },
  github: {
    repository: "openai/codex",
    number: 42,
    url: "https://github.com/openai/codex/pull/42",
    title: "Confidence",
    state: "OPEN",
    draft: false,
    headBranch: "feature/confidence",
    head: "a".repeat(40),
    baseBranch: "main",
    mergeState: "CLEAN",
    reviewDecision: "APPROVED",
    updatedAt: checkedAt,
  },
  identity: { state: "exact", detail: "Exact head." },
  requiredChecks: {
    state: "passed", detail: "All required checks passed.",
    checks: [{ name: "Linux x64", state: "passed", detailsUrl: null, sourceAppId: 77 }],
  },
  checks: [{
    name: "Linux x64",
    workflow: "CI",
    state: "passed",
    detailsUrl: null,
    startedAt: checkedAt,
    completedAt: checkedAt,
  }],
  checksTruncated: false,
  platforms: [
    { platform: "Linux", state: "passed", checks: [{ name: "Linux x64", state: "passed" }] },
    { platform: "Windows", state: "missing", checks: [] },
    { platform: "macOS", state: "missing", checks: [] },
  ],
  reviewThreads: [],
  reviewThreadsTruncated: false,
  files: [{ path: "src/example.ts", area: "Shared contracts", insertions: 2, deletions: 1 }],
  totalFiles: 1,
  filesTruncated: false,
  areas: [{ name: "Shared contracts", files: 1 }],
  changedTestFiles: [],
  focusedTestChecks: ["Linux x64"],
  bundle: { state: "not-published", summary: "No delta." },
  authorClaim: null,
  mergeReadiness: { state: "blocked", blockers: ["Windows coverage is missing."] },
  releaseReadiness: { state: "not-proven", detail: "Tag workflow required." },
};
describe("server event request-result trust boundary", () => {
  it.each([
    undefined, null, { state: "passed", detail: "Missing checks.", checks: [] },
    { ...preMergeConfidence.requiredChecks, state: "green" },
    { ...preMergeConfidence.requiredChecks, state: "pending" },
    { ...preMergeConfidence.requiredChecks, state: "missing" },
    { ...preMergeConfidence.requiredChecks, state: "failed" },
    { ...preMergeConfidence.requiredChecks, state: "unknown", checks: [] },
    ...["file:///private", "https://github.com@outside.com/repo", "https://github.com/openai/codex/releases/download/a/b"].map(
      (detailsUrl) => ({ ...preMergeConfidence.requiredChecks, checks: [{ ...preMergeConfidence.requiredChecks.checks[0], detailsUrl }] }),
    ),
    { ...preMergeConfidence.requiredChecks, checks: [{ ...preMergeConfidence.requiredChecks.checks[0], state: "pending" }] },
    { ...preMergeConfidence.requiredChecks, checks: [{ ...preMergeConfidence.requiredChecks.checks[0], sourceAppId: "77" }] },
    { ...preMergeConfidence.requiredChecks, checks: [{ ...preMergeConfidence.requiredChecks.checks[0], detailsUrl: 1 }] },
  ])("rejects malformed or contradictory required checks %j", (requiredChecks) => {
    expect(() => parseServerEvent(event({
      kind: "git.pr.confidence", confidence: { ...preMergeConfidence, requiredChecks },
    }))).toThrow("Malformed server event");
  });

  it.each([undefined, false, true])("accepts optional Git safety flags set to %s", (value) => {
    expect(parseServerEvent(event({ kind: "git.status", status: { ...gitStatus, truncated: value } }))).toBeTruthy();
    expect(parseServerEvent(event({ kind: "git.branches", branches: [
      { name: "main", current: true, remote: false, worktreePath: null, checkedOut: value },
    ] }))).toBeTruthy();
  });

  it.each(["false", 0, 1, null, {}, []].map((value) => ({ value })))("rejects malformed Git safety flags set to $value", ({ value }) => {
    expect(() => parseServerEvent(event({ kind: "git.status", status: { ...gitStatus, truncated: value } })))
      .toThrow("Malformed server event");
    expect(() => parseServerEvent(event({ kind: "git.branches", branches: [
      { name: "main", current: true, remote: false, worktreePath: null, checkedOut: value },
    ] }))).toThrow("Malformed server event");
  });

  it.each([
    { kind: "backend.profile", profile: backendProfile },
    { kind: "backend.profile", profile: backendProfile, credentialCleared: true },
    { kind: "backend.profile.probe", profile: backendProfile },
    { kind: "backend.profile.probe", profile: backendProfile, skippedModelIds: [] },
    { kind: "backend.profile.probe", profile: backendProfile, skippedModelIds: ["model-b", "model-c"] },
    {
      kind: "backend.profile.models",
      profileId: nativeBackend.id,
      models: [{ id: "gpt-6.1-sol", displayName: "GPT-6.1 Sol" }],
    },
    {
      kind: "workspace.entries",
      directory: "src",
      entries: [{ path: "src/example.ts", kind: "file" }],
      truncated: false,
    },
    {
      kind: "workspace.file",
      usedFallback: false,
      file: {
        path: "src/example.ts",
        content: "export {};",
        truncated: false,
        language: "typescript",
        contentDigest: "sha256:abc",
        modifiedAt: "2030-01-01T00:00:00.000Z",
        authorityRef: "authority-1",
      },
    },
    {
      kind: "git.branches",
      branches: [{ name: "main", current: true, remote: false, worktreePath: null }],
    },
    { kind: "git.pr.confidence", confidence: preMergeConfidence },
    {
      kind: "project.actions",
      actions: [{ id: "test", label: "Test", command: "npm test", preview: false }],
    },
    { kind: "duo.pending", launchIds: ["launch-1"], hasMore: false },
    {
      kind: "duo.prepared",
      launchId: "launch-1",
      state: "prepared",
      sides: [
        { ordinal: 0, conversationId: "conversation-1", turnId: "turn-1" },
        { ordinal: 1, conversationId: "conversation-2", turnId: "turn-2" },
      ],
      comparison: { conversationId: "conversation-3" },
    },
    {
      kind: "duo.status",
      launchId: "launch-1",
      state: "running",
      error: null,
      sides: [
        { ordinal: 0, conversationId: "conversation-1", turnId: "turn-1", dispatchState: "started" },
        { ordinal: 1, conversationId: "conversation-2", turnId: "turn-2", dispatchState: "started" },
      ],
      comparison: {
        state: "waiting",
        conversationId: null,
        turnId: null,
        attempt: 0,
        error: null,
      },
    },
    {
      kind: "git.status",
      status: gitStatus,
    },
    {
      kind: "git.workspace.status",
      status: {
        repositories: [{
          repositoryPath: ".",
          workspacePrefix: "src",
          authorityRef: "authority-1",
          state: "ready",
          error: null,
          branch: "main",
          upstream: "origin/main",
          ahead: 0,
          behind: 0,
          hasRemote: true,
          pullRequest,
          files: [changedFile],
          insertions: 2,
          deletions: 1,
          clean: false,
          truncated: false,
        }],
        files: 1,
        insertions: 2,
        deletions: 1,
        scannedDirectories: 2,
        skippedDirectories: 0,
        discoveredRepositories: 1,
        repositoryLimit: 64,
        partial: false,
        truncated: false,
        issues: [],
      },
    },
    { kind: "git.diff", diff },
    {
      kind: "git.workspace.diff",
      diff: { ...diff, repositoryPath: ".", reviewMetadataChanged: false },
    },
    {
      kind: "git.turn.diff",
      diff: {
        ...diff,
        artifactId: "artifact-1",
        turnId: "turn-1",
        title: "Turn changes",
        completeness: "complete",
        patchState: "available",
      },
    },
    {
      kind: "git.reversal.plan",
      plan: {
        authorityRef: "authority-1",
        filePath: "src/example.ts",
        hunkId: "hunk-1",
        hunkHeader: "@@ -1 +1 @@",
        selectedLineCount: 1,
        changedLineCount: 1,
        affectedLayers: ["worktree"],
        validation: {
          diffFingerprint: "diff",
          fileFingerprint: "file",
          hunkFingerprint: "hunk",
          selectionFingerprint: "selection",
          gitStateFingerprint: "state",
        },
      },
    },
    {
      kind: "git.reversal",
      diff,
      operation: {
        id: "operation-1",
        authorityRef: "authority-1",
        repositoryPath: ".",
        filePath: "src/example.ts",
        selectedLineCount: 1,
        affectedLayers: ["worktree"],
        createdAt: "2030-01-01T00:00:00.000Z",
      },
    },
    {
      kind: "review.selection.answer",
      answer: {
        conversationId: conversation.id,
        repositoryPath: ".",
        fingerprint: "diff",
        filePath: "src/example.ts",
        hunkId: "hunk-1",
        selectedLineCount: 1,
        question: "Safe?",
        answer: "Yes.",
        providerId: "codex",
        modelSelection: selection,
        generatedAt: "2030-01-01T00:00:00.000Z",
      },
    },
    {
      kind: "review.summary",
      summary: {
        conversationId: conversation.id,
        fingerprint: "diff",
        providerId: "codex",
        harnessId: selection.harnessId,
        backendProfileId: selection.backendProfileId,
        model: selection.modelId,
        overall: "Looks good.",
        classifications: [{ classification: "test-impact", evidence: "Tests changed." }],
        files: [{
          path: "src/example.ts",
          summary: "Safe change.",
          classifications: [],
          hunks: [{ hunkId: "hunk-1", summary: "Guarded.", classifications: [] }],
        }],
        generatedAt: "2030-01-01T00:00:00.000Z",
      },
    },
    {
      kind: "conversation.detail",
      conversationId: conversation.id,
      state: "ready",
      detail: conversationDetail,
      sync: { runtimeGeneration: "runtime-1", latestSequence: 4 },
    },
  ])("accepts a complete $kind projection", (result) => {
    expect(parseServerEvent(event(result))).toMatchObject({
      type: "request.result",
      result: { kind: result.kind },
    });
  });
  it.each([
    {
      kind: "backend.profile",
      profile: { ...backendProfile, compatibility: { state: "verified" } },
    },
    {
      kind: "backend.profile.probe",
      profile: {
        ...backendProfile,
        models: [{
          ...backendProfile.models[0],
          reasoningOptions: [{ value: "high", label: "High", description: 7 }],
        }],
      },
    },
    {
      kind: "backend.profile",
      profile: {
        ...backendProfile,
        routing: { mode: "simple", primaryModelId: "missing-model" },
      },
    },
    {
      kind: "backend.profile.probe",
      profile: {
        ...backendProfile,
        latestProbe: {
          ...backendProfile.latestProbe,
          contextWindow: {
            ...backendProfile.latestProbe.contextWindow,
            tokens: "many",
          },
        },
      },
    },
    { kind: "backend.profile", profile: backendProfile, credentialCleared: "yes" },
    { kind: "backend.profile.probe", profile: backendProfile, skippedModelIds: "model-b" },
    { kind: "backend.profile.probe", profile: backendProfile, skippedModelIds: ["model-b", "model-b"] },
    { kind: "backend.profile.probe", profile: backendProfile, skippedModelIds: [""] },
    { kind: "backend.profile", profile: { ...backendProfile, routeKind: "api-key" } },
    { kind: "backend.profile", profile: { ...backendProfile, providerId: "claude" } },
    {
      kind: "backend.profile.probe",
      profile: {
        ...backendProfile,
        models: [{ ...backendProfile.models[0], latestProbe: { ...backendProbe, modelId: "other" } }],
      },
    },
    {
      kind: "backend.profile.models",
      profileId: nativeBackend.id,
      models: [{ id: "a", displayName: "A" }, { id: "a", displayName: "Again" }],
    },
    { kind: "backend.profile.models", profileId: nativeBackend.id, models: [{ id: "a" }] },
    { kind: "workspace.entries", directory: "", entries: [{ path: "x" }], truncated: false },
    { kind: "workspace.file", file: { path: "x", content: 7 } },
    {
      kind: "workspace.file",
      usedFallback: "yes",
      file: {
        path: "x",
        content: "x",
        truncated: false,
        language: "text",
        contentDigest: "sha256:abc",
        modifiedAt: "2030-01-01T00:00:00.000Z",
      },
    },
    { kind: "git.branches", branches: [{ name: "main", current: "yes" }] },
    {
      kind: "git.pr.confidence",
      confidence: {
        ...preMergeConfidence,
        checks: [{ ...preMergeConfidence.checks[0], state: "green-ish" }],
      },
    },
    {
      kind: "git.pr.confidence",
      confidence: {
        ...preMergeConfidence,
        platforms: [{ platform: "Linux", state: "passed", checks: [{ name: "Linux", state: "green-ish" }] }],
      },
    },
    { kind: "project.actions", actions: [{ id: "test", label: "Test", command: "x", preview: "no" }] },
    { kind: "duo.pending", launchIds: [7], hasMore: false },
    {
      kind: "duo.prepared",
      launchId: "launch",
      state: "prepared",
      sides: [
        { ordinal: 0, conversationId: "one", turnId: "turn" },
        { ordinal: 0, conversationId: "two", turnId: "turn" },
      ],
    },
    {
      kind: "duo.status",
      launchId: "launch",
      state: "running",
      cancelRequested: "yes",
      error: null,
      sides: [
        { ordinal: 0, conversationId: "one", turnId: "turn-one", dispatchState: "started" },
        { ordinal: 1, conversationId: "two", turnId: "turn-two", dispatchState: "started" },
      ],
    },
    {
      kind: "git.status",
      status: { files: [{ ...changedFile, insertions: "2" }] },
    },
    { kind: "git.workspace.status", status: { repositories: [{ repositoryPath: "." }] } },
    { kind: "git.diff", diff: { patch: "", truncated: false, files: [{ path: "x" }] } },
    { kind: "git.reversal.plan", plan: { filePath: "x", validation: {} } },
    { kind: "git.reversal", diff, operation: { id: "operation" } },
    {
      kind: "review.selection.answer",
      answer: { conversationId: "conversation", modelSelection: { ...selection, capabilities: [{}] } },
    },
    {
      kind: "review.selection.answer",
      answer: {
        conversationId: "conversation",
        modelSelection: {
          ...selection,
          providerOptions: { apiKey: "must-not-cross-the-runtime-boundary" },
        },
      },
    },
    {
      kind: "review.selection.answer",
      answer: {
        conversationId: "conversation",
        modelSelection: {
          ...selection,
          providerOptions: { metadata: "x".repeat(33_000) },
        },
      },
    },
    {
      kind: "review.summary",
      summary: {
        conversationId: "conversation",
        fingerprint: "diff",
        providerId: "codex",
        harnessId: null,
        backendProfileId: null,
        model: null,
        overall: "Broken",
        classifications: [{ classification: "invented", evidence: "No." }],
        files: [],
        generatedAt: "now",
      },
    },
    {
      kind: "conversation.detail",
      conversationId: conversation.id,
      state: "ready",
      detail: {
        ...conversationDetail,
        messages: [{ ...conversationDetail.messages[0], attachments: [{ id: "bad" }] }],
      },
    },
  ])("rejects malformed nested $kind state", (result) => {
    expect(() => parseServerEvent(event(result))).toThrow("Malformed server event");
  });
  it.each([
    { available: true, remoteName: null, forge: null, unavailableReason: "no-remotes" }, { available: true, remoteName: "", forge: "github", unavailableReason: null },
    { available: false, remoteName: "origin", forge: "github", unavailableReason: "unsupported-forge" }, { available: false, remoteName: null, forge: null, unavailableReason: null },
    { available: false, remoteName: "origin", forge: null, unavailableReason: "no-remotes" }, { available: false, remoteName: null, forge: null, unavailableReason: "unsupported-url" },
  ])("rejects incoherent pull-request capability state", (next) => {
    expect(() => parseServerEvent(event({ kind: "git.status", status: { ...gitStatus, pullRequest: next } }))).toThrow("Malformed server event");
  });
  it.each([
    [pullRequest, false, "main"], [pullRequest, true, null],
    [{ available: false, remoteName: null, forge: null, unavailableReason: "no-remotes" }, true, "main"], [{ available: false, remoteName: null, forge: null, unavailableReason: "no-branch" }, true, "main"],
    [{ available: false, remoteName: null, forge: null, unavailableReason: "no-remotes" }, false, null],
  ])("rejects pull-request capability contradictions with Git state", (next, hasRemote, branch) => {
    expect(() => parseServerEvent(event({ kind: "git.status", status: { ...gitStatus, hasRemote, branch, pullRequest: next } }))).toThrow("Malformed server event");
  });
  it("accepts the non-repository no-remotes projection", () => {
    expect(parseServerEvent(event({ kind: "git.status", status: { ...gitStatus, isRepository: false, root: null, branch: null, upstream: null, hasRemote: false, pullRequest: { available: false, remoteName: null, forge: null, unavailableReason: "no-remotes" } } }))).toBeTruthy();
  });
});

describe("usage dashboard event trust boundary", () => {
  const measured = {
    value: 0,
    measuredRequests: 0,
    totalRequests: 0,
    coverage: "complete",
  };
  const dashboard = {
    generatedAt: "2026-06-30T12:00:00.000Z",
    range: {
      days: 7,
      fromInclusive: "2026-06-24T00:00:00.000Z",
      toExclusive: "2026-07-01T00:00:00.000Z",
      startDate: "2026-06-24",
      endDate: "2026-06-30",
      timeZone: "UTC",
    },
    totals: {
      requestCount: 0,
      completedCount: 0,
      failedCount: 0,
      cancelledCount: 0,
      interruptedCount: 0,
      activeDays: 0,
      runtime: measured,
      processedTokens: measured,
      cost: measured,
    },
    daily: Array.from({ length: 7 }, (_, index) => ({
      date: `2026-06-${24 + index}`,
      requestCount: 0,
      completedCount: 0,
      failedCount: 0,
      cancelledCount: 0,
      interruptedCount: 0,
      runtime: measured,
      processedTokens: measured,
      cost: measured,
      providers: [],
    })),
    providers: [],
    models: [],
    tokens: {
      input: measured,
      cachedInput: measured,
      cacheWriteInput: measured,
      output: measured,
      reasoningOutput: measured,
    },
    cost: {
      status: "unavailable",
      reason: null,
      pricing: { status: "unavailable", source: "https://prices.example.test/list.json", fetchedAt: null, modelCount: 0 },
      byType: { input: 0, cachedInput: 0, cacheWriteInput: 0, output: 0 },
      cacheSavings: 0,
    },
  };

  it("accepts safe aggregates and rejects malformed or duplicate series", () => {
    expect(parseServerEvent(event({
      kind: "usage.dashboard",
      dashboard,
    }))).toBeTruthy();
    expect(() => parseServerEvent(event({
      kind: "usage.dashboard",
      dashboard: {
        ...dashboard,
        totals: { ...dashboard.totals, requestCount: -1 },
      },
    }))).toThrow("Malformed server event");
    expect(() => parseServerEvent(event({
      kind: "usage.dashboard",
      dashboard: {
        ...dashboard,
        totals: {
          ...dashboard.totals,
          requestCount: 1,
          processedTokens: { ...measured, coverage: "partial" },
        },
      },
    }))).toThrow("Malformed server event");
    expect(() => parseServerEvent(event({
      kind: "usage.dashboard",
      dashboard: {
        ...dashboard,
        totals: {
          ...dashboard.totals,
          processedTokens: { ...measured, coverage: "partial" },
        },
      },
    }))).toThrow("Malformed server event");
    expect(() => parseServerEvent(event({
      kind: "usage.dashboard",
      dashboard: {
        ...dashboard,
        daily: dashboard.daily.map((day) => ({
          ...day,
          date: dashboard.daily[0]!.date,
        })),
      },
    }))).toThrow("Malformed server event");
    expect(() => parseServerEvent(event({
      kind: "usage.dashboard",
      dashboard: {
        ...dashboard,
        daily: dashboard.daily.map((day) => {
          const { providers: _providers, ...withoutProviders } = day;
          return withoutProviders;
        }),
      },
    }))).toThrow("Malformed server event");
    expect(() => parseServerEvent(event({
      kind: "usage.dashboard",
      dashboard: {
        ...dashboard,
        range: { ...dashboard.range, days: "7" },
      },
    }))).toThrow("Malformed server event");
    for (const cost of [
      { ...measured, value: -0.01 },
      { ...measured, value: Number.POSITIVE_INFINITY },
      { ...measured, value: null },
      { ...measured, totalRequests: 3 },
    ]) {
      expect(() => parseServerEvent(event({
        kind: "usage.dashboard",
        dashboard: { ...dashboard, totals: { ...dashboard.totals, cost } },
      }))).toThrow("Malformed server event");
    }
    for (const cost of [
      { ...dashboard.cost, status: "billed" },
      { ...dashboard.cost, pricing: { ...dashboard.cost.pricing, status: "live" } },
      { ...dashboard.cost, byType: { ...dashboard.cost.byType, output: -1 } },
      { ...dashboard.cost, cacheSavings: "0" },
    ]) {
      expect(() => parseServerEvent(event({
        kind: "usage.dashboard",
        dashboard: { ...dashboard, cost },
      }))).toThrow("Malformed server event");
    }
  });
});
describe("server event settings trust boundary", () => {
  const snapshotEvent = (settings: unknown): unknown => ({
    type: "snapshot.updated",
    snapshot: {
      projects: [],
      conversations: [],
      runs: [],
      providers: [],
      settings,
      activeProjectId: null,
      activeConversationId: null,
    },
  });
  it("accepts the canonical settings projection", () => {
    expect(parseServerEvent(snapshotEvent(defaultSettings))).toMatchObject({
      type: "snapshot.updated",
    });
  });
  it("accepts Antigravity as the default provider", () => {
    expect(parseServerEvent(snapshotEvent({
      ...defaultSettings,
      defaultProvider: "antigravity",
    }))).toMatchObject({ type: "snapshot.updated" });
  });
  it.each([
    ["theme", "sepia"],
    ["darkCustomColor", "#12345g"],
    ["defaultProvider", "unknown-provider"],
    ["terminalFontSize", 13.5],
  ])("rejects malformed nested settings.%s", (key, invalidValue) => {
    expect(() => parseServerEvent(snapshotEvent({
      ...defaultSettings,
      [key]: invalidValue,
    }))).toThrow("Malformed server event");
  });
});
describe("server event conversation discriminant boundary", () => {
  const snapshotEvent = (shell: unknown): unknown => ({
    type: "conversation.shell.updated",
    conversation: shell,
    runs: [],
  });
  const detailEvent = (nextConversation: unknown): unknown => event({
    kind: "conversation.detail",
    conversationId: conversation.id,
    state: "ready",
    detail: {
      ...conversationDetail,
      conversation: nextConversation,
    },
  });
  it("accepts canonical conversation enums through shell and detail projections", () => {
    expect(parseServerEvent(snapshotEvent(conversationShell)))
      .toMatchObject({ type: "conversation.shell.updated" });
    expect(parseServerEvent(detailEvent(conversation))).toMatchObject({
      type: "request.result",
      result: { kind: "conversation.detail", state: "ready" },
    });
  });
  it("decodes shells from before history was published as established history", () => {
    const decoded = parseServerEvent(snapshotEvent(conversationShell));
    if (decoded.type !== "conversation.shell.updated") throw new Error("Expected a shell event.");
    expect(decoded.conversation).not.toHaveProperty("hasHistory");
    expect(conversationHasHistory(decoded.conversation)).toBe(true);
    for (const hasHistory of [true, false]) {
      const published = parseServerEvent(snapshotEvent({ ...conversationShell, hasHistory }));
      if (published.type !== "conversation.shell.updated") throw new Error("Expected a shell event.");
      expect(conversationHasHistory(published.conversation)).toBe(hasHistory);
    }
    expect(() => parseServerEvent(snapshotEvent({ ...conversationShell, hasHistory: "no" })))
      .toThrow("Malformed server event");
  });
  it("ignores the retired mixed-provider flag on details from older runtimes", () => {
    for (const mixedProviderHistory of [true, false, 1]) {
      const published = parseServerEvent(detailEvent({ ...conversation, mixedProviderHistory }));
      if (published.type !== "request.result" || published.result.kind !== "conversation.detail"
        || published.result.state !== "ready") throw new Error("Expected a ready detail.");
      expect(published.result.detail.conversation.id).toBe(conversation.id);
    }
  });
  it("accepts only finite continuation reason codes in shell and turn projections", () => {
    expect(parseServerEvent(snapshotEvent({
      ...conversationShell,
      latestTurn: {
        ...conversationShell.latestTurn,
        continuationReasonCode: "provider-installation-changed",
      },
    }))).toMatchObject({ type: "conversation.shell.updated" });
    expect(() => parseServerEvent(snapshotEvent({
      ...conversationShell,
      latestTurn: {
        ...conversationShell.latestTurn,
        continuationReasonCode: "provider supplied arbitrary text",
      },
    }))).toThrow("Malformed server event");

    expect(parseServerEvent(detailEvent(conversation))).toMatchObject({
      type: "request.result",
    });
    expect(() => parseServerEvent(event({
      kind: "conversation.detail",
      conversationId: conversation.id,
      state: "ready",
      detail: {
        ...conversationDetail,
        agentTurns: [{
          ...conversationDetail.agentTurns[0],
          continuationReasonCode: "unbounded provider reason",
        }],
      },
    }))).toThrow("Malformed server event");
  });
  it("accepts only bounded session recovery counts on turn projections", () => {
    const detail = (sessionRecovery: unknown) => event({
      kind: "conversation.detail",
      conversationId: conversation.id,
      state: "ready",
      detail: {
        ...conversationDetail,
        agentTurns: [{ ...conversationDetail.agentTurns[0], sessionRecovery }],
      },
    });
    for (const accepted of [
      undefined,
      null,
      { restoredMessageCount: 0, omittedMessageCount: 0 },
      { restoredMessageCount: 113, omittedMessageCount: 20 },
      { restoredMessageCount: 2, omittedMessageCount: 0, withheldMessageCount: 3 },
    ]) {
      expect(parseServerEvent(detail(accepted))).toMatchObject({ type: "request.result" });
    }
    for (const rejected of [
      "restored",
      [],
      { restoredMessageCount: 1 },
      { restoredMessageCount: -1, omittedMessageCount: 0 },
      { restoredMessageCount: 1.5, omittedMessageCount: 0 },
      { restoredMessageCount: 1, omittedMessageCount: "0" },
      { restoredMessageCount: 1, omittedMessageCount: 0, transcript: "leaked" },
      { restoredMessageCount: 0, omittedMessageCount: 0, withheldMessageCount: -1 },
      { restoredMessageCount: 0, omittedMessageCount: 0, withheldMessageCount: "2" },
      { restoredMessageCount: 0, omittedMessageCount: 0, historyWithheld: "endpoint-changed" },
      { resumeRejected: true },
      { restoredMessageCount: 2_000_000, omittedMessageCount: 0 },
    ]) {
      expect(() => parseServerEvent(detail(rejected))).toThrow("Malformed server event");
    }
  });
  it("accepts only authoritative or inferred turn associations", () => {
    const detail = (association: unknown) => event({
      kind: "conversation.detail",
      conversationId: conversation.id,
      state: "ready",
      detail: {
        ...conversationDetail,
        agentTurns: [{ ...conversationDetail.agentTurns[0], association }],
      },
    });
    for (const accepted of ["authoritative", "inferred"]) {
      expect(parseServerEvent(detail(accepted))).toMatchObject({ type: "request.result" });
    }
    for (const rejected of ["guessed", "", null, undefined]) {
      expect(() => parseServerEvent(detail(rejected))).toThrow("Malformed server event");
    }
  });
  it("validates response-speed identity while allowing pending conversation transitions", () => {
    expect(() => parseServerEvent(snapshotEvent({
      ...conversationShell,
      latestTurn: {
        ...conversationShell.latestTurn,
        continuationIdentity: {
          ...conversationShell.latestTurn.continuationIdentity,
          performanceModeIdentity: "fast:turbo",
        },
      },
    }))).toThrow("Malformed server event");

    const fastSelection = providerNativeModelSelection({
      providerId: "codex",
      modelId: "gpt-test",
      reasoningEffort: "high",
      providerOptions: { fastMode: "priority" },
    });
    expect(parseServerEvent(snapshotEvent({
      ...conversationShell,
      modelSelection: fastSelection,
      continuationIdentity: continuationIdentityForSelection(selection),
    }))).toMatchObject({ type: "conversation.shell.updated" });
    expect(parseServerEvent(snapshotEvent({
      ...conversationShell,
      continuationIdentity: continuationIdentityForSelection(fastSelection),
    }))).toMatchObject({ type: "conversation.shell.updated" });
    expect(() => parseServerEvent(snapshotEvent({
      ...conversationShell,
      latestTurn: {
        ...conversationShell.latestTurn,
        modelSelection: fastSelection,
        continuationIdentity: continuationIdentityForSelection(selection),
      },
    }))).toThrow("Malformed server event");

    const cursorSelection = providerNativeModelSelection({
      providerId: "cursor",
      modelId: "cursor-test",
    });
    expect(() => parseServerEvent(snapshotEvent({
      ...conversationShell,
      providerId: "cursor",
      modelSelection: cursorSelection,
      continuationIdentity: {
        ...continuationIdentityForSelection(cursorSelection),
        performanceModeIdentity: "fast:priority",
      },
      model: cursorSelection.modelId,
      latestTurn: null,
    }))).toThrow("Malformed server event");
    expect(() => parseServerEvent(snapshotEvent({
      ...conversationShell,
      continuationIdentity: {
        ...continuationIdentityForSelection(selection),
        performanceModeIdentity: "fast:fast",
      },
    }))).toThrow("Malformed server event");
    expect(() => parseServerEvent(snapshotEvent({
      ...conversationShell,
      latestTurn: {
        ...conversationShell.latestTurn,
        modelSelection: {
          ...cursorSelection,
          providerOptions: { fastMode: "priority" },
        },
        continuationIdentity: {
          ...continuationIdentityForSelection(cursorSelection),
          performanceModeIdentity: "fast:priority",
        },
        providerId: "cursor",
        harnessId: cursorSelection.harnessId,
        backendProfileId: cursorSelection.backendProfileId,
        model: cursorSelection.modelId,
      },
    }))).toThrow("Malformed server event");
  });
  it.each([
    ["providerId", "unknown-provider"],
    ["modelSelection", claudeSelection],
    ["continuationIdentity", { ...continuationIdentityForSelection(selection), harnessId: "claude-agent-sdk" }],
    ["continuationIdentity", { ...continuationIdentityForSelection(selection), backendProfileId: "native:claude" }],
    ["continuationIdentity", { ...continuationIdentityForSelection(selection), backendConfigurationRevision: 99 }],
    ["continuationIdentity", { ...continuationIdentityForSelection(selection), modelIdentity: "other-model" }], ["model", "other-model"], ["reasoningEffort", "low"],
    ["latestTurn", { ...conversationShell.latestTurn, modelSelection: claudeSelection }], ["latestTurn", { ...conversationShell.latestTurn, model: "other-model" }],
    ["status", "sleeping"],
  ])("rejects malformed shell conversation.%s", (key, invalidValue) => {
    expect(() => parseServerEvent(snapshotEvent({
      ...conversationShell,
      [key]: invalidValue,
    }))).toThrow("Malformed server event");
  });
  it.each([
    ["providerId", "unknown-provider"],
    ["status", "sleeping"],
    ["runState", { state: "completed", providerState: null, revision: 3 }],
    ["runState", { state: "retrying", providerState: "", revision: 3 }],
    ["runState", { state: "retrying", providerState: "x".repeat(201), revision: 3 }],
    ["runState", { state: "retrying", providerState: null, revision: -1 }],
  ])("rejects malformed shell latestTurn.%s", (key, invalidValue) => {
    expect(() => parseServerEvent(snapshotEvent({
      ...conversationShell,
      latestTurn: {
        ...conversationShell.latestTurn,
        [key]: invalidValue,
      },
    }))).toThrow("Malformed server event");
  });
  it.each([2 ** 31, Number.MAX_SAFE_INTEGER])("accepts safe run revision %s", (revision) => {
    const value = snapshotEvent({
      ...conversationShell,
      latestTurn: {
        ...conversationShell.latestTurn,
        runState: { state: "retrying", providerState: null, revision },
      },
    });
    expect(parseServerEvent(value)).toEqual(value);
  });

  it.each([1.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN])("rejects unsafe run revision %s", (revision) => {
    expect(() => parseServerEvent(snapshotEvent({
      ...conversationShell,
      latestTurn: {
        ...conversationShell.latestTurn,
        runState: { state: "retrying", providerState: null, revision },
      },
    }))).toThrow("Malformed server event");
  });

  it("accepts recorded context reads and rejects malformed ones", () => {
    const read = {
      targetMessageId: "message-1",
      targetTurnId: "turn-1",
      sourceConversationId: "conversation-2",
      sourceConversationTitle: "Export fix",
      sourceState: "available",
      access: "referenced",
      listedTurns: true,
      turnIds: ["turn-9"],
      firstReadAt: "2030-01-01T00:00:00.000Z",
      lastReadAt: "2030-01-01T00:00:01.000Z",
    };
    const ready = (contextReads: unknown) => event({
      kind: "conversation.detail",
      conversationId: conversation.id,
      state: "ready",
      detail: { ...conversationDetail, contextReads },
    });
    expect(() => parseServerEvent(ready([read]))).not.toThrow();
    for (const malformed of [
      { ...read, access: "anyone" },
      { ...read, sourceState: "gone" },
      { ...read, listedTurns: "yes" },
      { ...read, turnIds: [7] },
      { ...read, sourceConversationId: null },
    ]) {
      expect(() => parseServerEvent(ready([malformed]))).toThrow("Malformed server event");
    }
  });

  it("rejects a ready detail whose outer conversation identity disagrees", () => {
    expect(() => parseServerEvent(event({
      kind: "conversation.detail",
      conversationId: "different-conversation",
      state: "ready",
      detail: conversationDetail,
    }))).toThrow("Malformed server event");
  });
  it.each([
    "agentTurns",
    "turnGitArtifacts",
    "messages",
    "activities",
    "subagents",
    "reasonings",
    "usage",
    "plans",
    "goals",
    "checkpoints",
    "reviewSummaries",
    "reviewStates",
    "reviewNotes",
  ])("rejects a mismatched detail.%s conversation identity", (collectionName) => {
    const collection = Reflect.get(conversationDetail, collectionName) as Array<Record<string, unknown>>;
    expect(collection).not.toHaveLength(0);
    expect(() => parseServerEvent(event({
      kind: "conversation.detail",
      conversationId: conversation.id,
      state: "ready",
      detail: {
        ...conversationDetail,
        [collectionName]: [{
          ...collection[0],
          conversationId: "different-conversation",
        }],
      },
    }))).toThrow("Malformed server event");
  });
});
describe("server event provider identity boundary", () => {
  const harnessIds = {
    codex: "codex-app-server",
    claude: "claude-agent-sdk",
    cursor: "cursor-acp",
    kimi: "kimi-acp",
    opencode: "opencode-sdk",
    antigravity: "antigravity-acp",
    grok: "grok-acp",
  } as const;
  const provider = {
    id: "codex",
    label: "Codex",
    command: "codex",
    available: true,
    version: "1.0.0",
    executable: "/opt/bin/codex",
    installState: "installed",
    authState: "authenticated",
    canRun: true,
    statusMessage: null,
    models: [{ id: "gpt-test", label: "GPT Test", description: "Test model", isDefault: true, inputModalities: ["text"], reasoningOptions: [], defaultReasoningEffort: "high", fastMode: { providerValue: "priority", label: "Fast", description: "Faster responses", isDefault: false } }],
    rateLimits: [{ id: "five-hour", label: "Five hour", usedPercent: 20, remainingPercent: 80, windowMinutes: 300, resetsAt: checkedAt }],
    metadataState: {
      models: {
        freshness: "fresh",
        provenance: "provider",
        updatedAt: checkedAt,
        lastAttemptedAt: checkedAt,
        refreshing: false,
      },
      rateLimits: {
        freshness: "fresh",
        provenance: "provider",
        updatedAt: checkedAt,
        lastAttemptedAt: checkedAt,
        refreshing: false,
      },
    },
    capabilityContract: {
      schemaVersion: 1,
      harnessId: harnessIds.codex,
      manifestDigest: "a".repeat(64),
      installationVerified: true,
      installedVersion: "1.0.0",
      currentlyAvailableCount: 3,
      declaredCapabilityCount: 4,
      hostToolBridgeAvailable: true,
    },
  };
  const snapshotEvent = (providerInfo: unknown): unknown => ({
    type: "snapshot.updated",
    snapshot: {
      projects: [],
      conversations: [],
      runs: [],
      providers: [providerInfo],
      settings: defaultSettings,
      activeProjectId: null,
      activeConversationId: null,
    },
  });
  it("accepts bounded feature reasons and rejects inconsistent or unsafe feature evidence", () => {
    const capabilities = [
      { id: "images", state: "available" },
      { id: "reasoning", state: "available" },
      { id: "host-tool-bridge", state: "available" },
      { id: "compaction", state: "negotiation-required" },
    ];
    const withCapabilities = (entries: unknown) => snapshotEvent({
      ...provider, capabilityContract: { ...provider.capabilityContract, capabilities: entries },
    });
    expect(parseServerEvent(withCapabilities(capabilities))).toMatchObject({ type: "snapshot.updated" });
    for (const entries of [
      capabilities.slice(1),
      [...capabilities.slice(0, 3), capabilities[0]],
      [...capabilities.slice(0, 3), { id: "compaction", state: "invented" }],
      [...capabilities.slice(0, 3), { id: "/private/path", state: "unsupported" }],
      [...capabilities.slice(0, 3), { id: "compaction", state: "available" }],
      [...capabilities.slice(0, 3), { id: "compaction", state: "unsupported", token: "private" }],
    ]) {
      expect(() => parseServerEvent(withCapabilities(entries))).toThrow("Malformed server event");
    }
  });
  it.each(["codex", "claude", "cursor", "kimi", "opencode", "antigravity", "grok"])(
    "accepts the canonical %s provider identity",
    (id) => {
      const expectedFastMode = id === "codex"
        ? provider.models[0].fastMode
        : id === "claude"
          ? { ...provider.models[0].fastMode, providerValue: "fast" }
          : null;
      expect(parseServerEvent(snapshotEvent({
        ...provider,
        id,
        models: [{ ...provider.models[0], fastMode: expectedFastMode }],
        capabilityContract: {
          ...provider.capabilityContract,
          harnessId: harnessIds[id as keyof typeof harnessIds],
        },
        agentThreadManagement: {
          state: "supported",
          detail: "Audited runtime capability.",
        },
      }))).toMatchObject({
        type: "snapshot.updated",
      });
    },
  );
  it.each(["Claude account", "Console API key", "ChatGPT account", "OpenAI API key"])(
    "accepts the reported %s account kind",
    (accountKind) => {
      expect(parseServerEvent(snapshotEvent({ ...provider, accountKind }))).toMatchObject({
        type: "snapshot.updated",
      });
    },
  );
  it.each([
    ["provider identity", { ...provider, id: "unknown-provider" }], ["model IDs", { ...provider, models: [provider.models[0], { ...provider.models[0] }] }],
    ["Fast mode metadata", { ...provider, models: [{ ...provider.models[0], fastMode: { providerValue: 1, label: "Fast", description: "Broken", isDefault: false } }] }],
    ["cross-provider Fast mode", { ...provider, id: "cursor" }],
    ["wrong native Fast value", { ...provider, models: [{ ...provider.models[0], fastMode: { ...provider.models[0].fastMode, providerValue: "fast" } }] }],
    ["empty Fast label", { ...provider, models: [{ ...provider.models[0], fastMode: { ...provider.models[0].fastMode, label: "" } }] }],
    ["oversized Fast description", { ...provider, models: [{ ...provider.models[0], fastMode: { ...provider.models[0].fastMode, description: "x".repeat(501) } }] }],
    ["undeclared Fast metadata", { ...provider, models: [{ ...provider.models[0], fastMode: { ...provider.models[0].fastMode, apiKey: "never-cross-ipc" } }] }],
    ["rate-limit IDs", { ...provider, rateLimits: [provider.rateLimits[0], { ...provider.rateLimits[0] }] }],
    ["chat-tool capability", { ...provider, agentThreadManagement: { state: "invented", detail: "Unsafe" } }],
    ["account kind", { ...provider, accountKind: "claude-account" }],
    ["capability schema", { ...provider, capabilityContract: { ...provider.capabilityContract, schemaVersion: 99 } }],
    ["capability provider relationship", { ...provider, capabilityContract: { ...provider.capabilityContract, harnessId: harnessIds.claude } }],
    ["capability digest", { ...provider, capabilityContract: { ...provider.capabilityContract, manifestDigest: "unsafe" } }],
    ["capability version", { ...provider, capabilityContract: { ...provider.capabilityContract, installedVersion: "/mnt/customer/private.txt" } }],
    ["capability counts", { ...provider, capabilityContract: { ...provider.capabilityContract, currentlyAvailableCount: 5 } }],
    ["unverified capability evidence", { ...provider, capabilityContract: { ...provider.capabilityContract, installationVerified: false } }],
    ["undeclared capability payload", { ...provider, capabilityContract: { ...provider.capabilityContract, prompt: "never-cross-ipc" } }],
  ])("rejects duplicate or malformed %s", (_label, malformed) => {
    expect(() => parseServerEvent(snapshotEvent(malformed))).toThrow("Malformed server event");
  });
});
describe("server event workspace-run discriminant boundary", () => {
  const run = {
    id: "run-1",
    kind: "agent",
    projectId: "project-1",
    conversationId: conversation.id,
    actionId: null,
    label: "Agent run",
    detail: null,
    status: "running",
    attentionState: "unseen",
    canStop: true,
    port: null,
    startedAt: checkedAt,
    finishedAt: null,
  };
  const snapshotEvent = (workspaceRun: unknown): unknown => ({
    type: "conversation.shell.updated",
    conversation: conversationShell,
    runs: [workspaceRun],
  });
  it("accepts a canonical workspace run", () => {
    expect(parseServerEvent(snapshotEvent(run))).toMatchObject({
      type: "conversation.shell.updated",
    });
  });
  it.each([
    ["status", "paused"],
  ])("rejects malformed workspace run %s", (key, invalidValue) => {
    expect(() => parseServerEvent(snapshotEvent({
      ...run,
      [key]: invalidValue,
    }))).toThrow("Malformed server event");
  });
});
describe("server event remaining discriminant and identity boundary", () => {
  const project = {
    id: "project-1",
    name: "Boundary",
    path: "/workspace/boundary", normalizedPath: "/workspace/boundary",
    repositoryIdentity: null, repositoryRoot: null,
    repositoryRelativePath: ".",
    groupingMode: null,
    gitRepositoryLimit: 64,
    color: "violet",
    status: "ready",
    createdAt: checkedAt, updatedAt: checkedAt,
  };
  const maintenance = {
    providerId: "codex", installedVersion: "1.0.0",
    latestVersion: "1.0.1", versionStatus: "update-available",
    freshness: "fresh", checkedAt,
    installMethod: "npm-global", updateAvailability: "available",
    updateLabel: "Update", instructionsUrl: "https://example.test/update",
    message: null, manualCommand: null,
  };
  const operation = {
    id: "operation-1", providerId: "codex",
    status: "running", startedAt: checkedAt,
    finishedAt: null, afterVersion: null,
    beforeVersion: "1.0.0", targetVersion: "1.0.1",
    message: "Updating", output: null,
    outputTruncated: false,
  };
  const provider = {
    id: "codex", label: "Codex",
    command: "codex", available: true,
    version: "1.0.0", executable: "/opt/bin/codex",
    installState: "installed", authState: "authenticated",
    canRun: true, statusMessage: null,
    models: [], rateLimits: [],
    metadataState: {
      models: {
        freshness: "fresh",
        provenance: "provider",
        updatedAt: checkedAt,
        lastAttemptedAt: checkedAt,
        refreshing: false,
      },
      rateLimits: {
        freshness: "stale",
        provenance: "persistent-cache",
        updatedAt: checkedAt,
        lastAttemptedAt: checkedAt,
        refreshing: false,
      },
    },
    maintenance,
  };
  const backendDefault = {
    scope: "global",
    projectId: null,
    selection,
    updatedAt: checkedAt,
  };
  const promptPreset = {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Review",
    body: "Review this patch.",
    route: null,
    position: 0,
    revision: 1,
    createdAt: checkedAt,
    updatedAt: checkedAt,
  };
  const lifecycleDiagnostics = {
    schemaVersion: 1,
    capturedAt: checkedAt,
    runtimeStartedAt: checkedAt,
    runtimeUptimeMs: 1_000,
    runtimeGenerationHash: "a".repeat(12),
    buildMetadata: null,
    systemBootRelationship: "current",
    startupBlockerCodes: [],
    quarantineReason: null,
    cleanupProofMethod: "current-generation-lease",
    ownedResources: {
      providerRuns: 0,
      turns: 0,
      terminals: 0,
      workspaceRuns: 0,
      interactions: 0,
      maintenanceOperations: 0,
    },
    activeProviders: [],
    providerMaintenance: [],
    updateHandoffPhase: null,
    unresolvedTurnCount: 0,
    unresolvedInteractionCount: 0,
    actionableState: "safe-and-ready",
  };
  const snapshot = (overrides: Record<string, unknown> = {}): unknown => ({
    projects: [project],
    conversations: [],
    runs: [],
    providers: [provider],
    maintenanceOperations: [operation],
    backendDefaults: [backendDefault],
    lifecycleDiagnostics,
    settings: defaultSettings,
    activeProjectId: project.id,
    activeConversationId: null,
    ...overrides,
  });
  const run = {
    id: "run-1", kind: "agent",
    projectId: project.id, conversationId: conversation.id,
    actionId: null, label: "Agent run",
    detail: null, status: "running",
    attentionState: "unseen", canStop: true,
    port: null, startedAt: checkedAt,
    finishedAt: null,
  };
  const approval = {
    id: "approval-1",
    providerId: "codex",
    conversationId: conversation.id,
    runId: "run-1",
    turnId: "turn-1",
    kind: "command",
    title: "Run tests",
    detail: null,
    command: "npm test",
    cwd: "/workspace/boundary",
    reason: null,
    networkScope: { host: "example.test", protocol: "https" },
    permissionRoots: [{ path: "/workspace/boundary", access: "read" }],
    availableDecisions: ["approve", "deny", "cancel"],
  };
  const input = {
    id: "input-1",
    providerId: "codex",
    conversationId: conversation.id,
    runId: "run-1",
    turnId: "turn-1",
    autoResolutionMs: null,
    questions: [{
      id: "question-1",
      header: "Choice",
      question: "Continue?",
      isOther: false,
      isSecret: false,
      allowMultiple: false,
      options: [{ id: "yes", label: "Yes", description: "Continue." }],
    }],
  };
  const workflow = {
    conversationId: conversation.id,
    goals: conversationDetail.goals,
    goalCapability: {
      kind: "inertia-local",
      available: true,
      label: "Inertia local goal",
      reason: "Local fallback.",
    },
    skills: [{
      id: "skill-1",
      conversationId: conversation.id,
      name: "review",
      description: "Review changes.",
      shortDescription: null,
      scope: "repo",
      enabled: true,
      source: "codex-native",
    }],
    skillsCapability: {
      kind: "codex-native",
      available: true,
      label: "Codex skills",
    },
    goalRefreshWarning: null,
    skillDiscovery: { truncated: false, warningCount: 0, synchronizedAt: checkedAt },
    refreshedAt: checkedAt,
  };
  it("accepts representative canonical snapshot and live projections", () => {
    expect(parseServerEvent({ type: "snapshot.updated", snapshot: snapshot() })).toBeTruthy();
    expect(parseServerEvent({ type: "snapshot.updated", snapshot: snapshot({ providers: [{
      ...provider, available: false, installState: "unresponsive", authState: "unknown", canRun: false,
    }] }) })).toBeTruthy();
    expect(parseServerEvent({ type: "agent.approval.requested", request: approval })).toBeTruthy();
    expect(parseServerEvent({ type: "agent.input.requested", request: input })).toBeTruthy();
    expect(parseServerEvent(event({ kind: "agent.workflow", workflow }))).toBeTruthy();
    const unavailableGoals = { kind: "unavailable", available: false, label: "Goals unavailable", reason: "History belongs elsewhere." };
    expect(parseServerEvent(event({ kind: "agent.workflow", workflow: { ...workflow, goalCapability: unavailableGoals } }))).toBeTruthy();
    expect(() => parseServerEvent(event({ kind: "agent.workflow", workflow: {
      ...workflow, goalCapability: { ...unavailableGoals, available: true },
    } }))).toThrow("Malformed server event");
    expect(() => parseServerEvent(event({ kind: "agent.workflow", workflow: {
      ...workflow, goalCapability: { kind: "unavailable", available: false, label: "Goals unavailable" },
    } }))).toThrow("Malformed server event");
    expect(parseServerEvent(event({
      kind: "agent.skills",
      conversationId: conversation.id,
      skills: workflow.skills,
      skillDiscovery: workflow.skillDiscovery,
    }))).toBeTruthy();
    const commandsResult = (commands: unknown, providerId: unknown = "claude"): unknown => event({
      kind: "agent.commands",
      conversationId: "11111111-1111-4111-8111-111111111111",
      providerId,
      commands,
    });
    const advisor = { name: "advisor", description: "Set the advisor model", argumentHint: "<fable|opus|off>" };
    expect(parseServerEvent(commandsResult([advisor, { name: "code-review", description: "", argumentHint: null }]))).toBeTruthy();
    expect(parseServerEvent(commandsResult([]))).toBeTruthy();
    expect(parseServerEvent(commandsResult([{
      name: "a".repeat(64),
      description: "\u{1F600}".repeat(300),
      argumentHint: "h".repeat(120),
    }]))).toBeTruthy();
    const maximal = Array.from({ length: 128 }, (_, index) => ({ name: `cmd-${index}`, description: "", argumentHint: null }));
    expect(parseServerEvent(commandsResult(maximal))).toBeTruthy();
    for (const providerId of ["gemini", "", null, 3]) {
      expect(() => parseServerEvent(commandsResult([advisor], providerId))).toThrow("Malformed server event");
    }
    for (const malformed of [
      [advisor, { ...advisor }],
      [{ ...advisor, name: "/advisor" }],
      [{ ...advisor, name: "two words" }],
      [{ ...advisor, name: "a".repeat(65) }],
      [{ ...advisor, description: "d".repeat(301) }],
      [{ ...advisor, description: "\u{1F600}".repeat(301) }],
      [{ ...advisor, argumentHint: "h".repeat(121) }],
      [{ ...advisor, argumentHint: 3 }],
      [{ name: "advisor", argumentHint: null }],
      [...maximal, { name: "one-more", description: "", argumentHint: null }],
      { length: 0 },
    ]) {
      expect(() => parseServerEvent(commandsResult(malformed))).toThrow("Malformed server event");
    }
  });
  it.each([
    ["maintenance provider", { providers: [{ ...provider, maintenance: {
      ...maintenance, providerId: "claude",
    } }] }],
    ["maintenance manual command", { providers: [{ ...provider, maintenance: {
      ...maintenance, manualCommand: 7,
    } }] }],
    ["operation provider", { maintenanceOperations: [{ ...operation, providerId: "unknown-provider" }] }],
    ["backend default relationship", { backendDefaults: [{
      ...backendDefault, scope: "global", projectId: "11111111-1111-4111-8111-111111111111",
    }] }],
    ["lifecycle schema", { lifecycleDiagnostics: { ...lifecycleDiagnostics, schemaVersion: 99 } }],
    ["lifecycle reason", { lifecycleDiagnostics: { ...lifecycleDiagnostics, quarantineReason: "raw-provider-failure" } }],
    ["lifecycle undeclared payload", { lifecycleDiagnostics: {
      ...lifecycleDiagnostics,
      prompt: "never-cross-ipc",
      providerPayload: { token: "secret" },
      path: "/mnt/customer/private.txt",
    } }],
  ])("rejects malformed snapshot %s", (_label, overrides) => {
    expect(() => parseServerEvent({
      type: "snapshot.updated",
      snapshot: snapshot(overrides),
    })).toThrow("Malformed server event");
  });
  it.each([
    ["subagent provider", "subagents", { ...conversationDetail.subagents[0], providerId: "unknown-provider" }],
    ["turn route", "agentTurns", { ...conversationDetail.agentTurns[0], modelSelection: claudeSelection }],
    ["turn model", "agentTurns", { ...conversationDetail.agentTurns[0], model: "other-model" }], ["turn alias", "agentTurns", { ...conversationDetail.agentTurns[0], modelAlias: "other" }],
    ["turn reasoning", "agentTurns", { ...conversationDetail.agentTurns[0], reasoningEffort: "low" }], ["turn revision", "agentTurns", { ...conversationDetail.agentTurns[0], configurationRevision: 99 }],
    ["turn run-state projection", "agentTurns", {
      ...conversationDetail.agentTurns[0],
      runState: { state: "failed", providerState: null, revision: 3 },
    }],
    ["turn usage session binding", "agentTurns", {
      ...conversationDetail.agentTurns[0],
      usageAtStart: {
        usedTokens: 10,
        totalProcessedTokens: 10,
        totalProcessedScope: "thread",
        maxTokens: 100,
        inputTokens: 8,
        cachedInputTokens: 0,
        cacheWriteInputTokens: 0,
        outputTokens: 2,
        reasoningOutputTokens: 0,
        compactsAutomatically: false,
        providerSessionBound: "yes",
        capturedAt: conversation.updatedAt,
      },
    }],
    ["turn user message", "agentTurns", { ...conversationDetail.agentTurns[0], userMessageId: "missing-message" }], ["turn terminal message", "agentTurns", { ...conversationDetail.agentTurns[0], terminalAssistantMessageId: "missing-message" }], ["turn terminal role", "agentTurns", { ...conversationDetail.agentTurns[0], terminalAssistantMessageId: "message-1" }], ["turn checkpoint", "agentTurns", { ...conversationDetail.agentTurns[0], checkpointId: "missing-checkpoint" }],
    ["user message role", "messages", { ...conversationDetail.messages[0], role: "assistant" }], ["user message turn", "messages", { ...conversationDetail.messages[0], turnId: "other-turn" }], ["checkpoint turn", "checkpoints", { ...conversationDetail.checkpoints[0], turnId: "other-turn" }],
    ["artifact turn", "turnGitArtifacts", { ...conversationDetail.turnGitArtifacts[0], turnId: "missing-turn" }], ["artifact run", "turnGitArtifacts", { ...conversationDetail.turnGitArtifacts[0], runId: "other-run" }],
    ["activity run", "activities", { ...conversationDetail.activities[0], runId: "other-run" }], ["subagent run", "subagents", { ...conversationDetail.subagents[0], runId: "other-run" }], ["reasoning run", "reasonings", { ...conversationDetail.reasonings[0], runId: "other-run" }], ["plan run", "plans", { ...conversationDetail.plans[0], runId: "other-run" }],
    ["attachment MIME", "messages", { ...conversationDetail.messages[0], attachments: [{
      id: "attachment-1", name: "x.exe", path: "/tmp/x.exe", mimeType: "application/x-msdownload", size: 1,
    }] }],
  ])("rejects malformed detail %s", (_label, collection, value) => {
    expect(() => parseServerEvent(event({
      kind: "conversation.detail",
      conversationId: conversation.id,
      state: "ready",
      detail: { ...conversationDetail, [collection]: [value] },
    }))).toThrow("Malformed server event");
  });
  it.each([
    ["turn", "agentTurns", conversationDetail.agentTurns[0], undefined], ["turn run", "agentTurns", conversationDetail.agentTurns[0], "turn-2"], ["Git artifact", "turnGitArtifacts", conversationDetail.turnGitArtifacts[0], undefined], ["artifact turn", "turnGitArtifacts", conversationDetail.turnGitArtifacts[0], "artifact-2"],
    ["message", "messages", conversationDetail.messages[0], undefined], ["activity", "activities", conversationDetail.activities[0], undefined],
    ["subagent", "subagents", conversationDetail.subagents[0], undefined], ["reasoning", "reasonings", conversationDetail.reasonings[0], undefined],
    ["checkpoint", "checkpoints", conversationDetail.checkpoints[0], undefined], ["review note", "reviewNotes", conversationDetail.reviewNotes[0], undefined],
    ["usage", "usage", conversationDetail.usage[0], undefined], ["plan run", "plans", conversationDetail.plans[0], undefined],
    ["goal source", "goals", conversationDetail.goals[0], undefined], ["review summary", "reviewSummaries", conversationDetail.reviewSummaries[0], undefined],
    ["review state key", "reviewStates", conversationDetail.reviewStates[0], undefined], ["subagent task identity", "subagents", { ...conversationDetail.subagents[0], providerTaskId: "task-1" }, "trace-2"], ["subagent agent identity", "subagents", { ...conversationDetail.subagents[0], providerAgentId: "agent-1" }, "trace-2"],
  ])("rejects duplicate detail %s identities", (_label, collection, entry, duplicateId) => {
    expect(() => parseServerEvent(event({
      kind: "conversation.detail", conversationId: conversation.id, state: "ready",
      detail: { ...conversationDetail, [collection]: [entry, { ...entry, id: duplicateId ?? ("id" in entry ? entry.id : undefined) }] },
    }))).toThrow("Malformed server event");
  });
  it.each([
    ["approval provider", { ...approval, providerId: "unknown-provider" }],
    ["approval protocol", { ...approval, networkScope: { host: "x", protocol: "ftp" } }],
    ["approval access", { ...approval, permissionRoots: [{ path: "/tmp", access: "execute" }] }],
  ])("rejects malformed %s", (_label, request) => {
    expect(() => parseServerEvent({
      type: "agent.approval.requested",
      request,
    })).toThrow("Malformed server event");
  });
  it("accepts a plan whose turn is outside the loaded page", () => {
    const published = event({
      kind: "conversation.detail", conversationId: conversation.id, state: "ready",
      detail: { ...conversationDetail, plans: [...conversationDetail.plans,
        { ...conversationDetail.plans[0], runId: "run-older", turnId: "turn-older" }] },
    });
    expect(parseServerEvent(published)).toEqual(published);
  });
  it("rejects an off-page plan whose run belongs to a loaded turn", () => {
    expect(() => parseServerEvent(event({
      kind: "conversation.detail", conversationId: conversation.id, state: "ready",
      detail: { ...conversationDetail, plans: [{ ...conversationDetail.plans[0], turnId: "turn-older" }] },
    }))).toThrow("Malformed server event");
  });
  it.each(["activities", "subagents", "reasonings"] as const)("rejects detail %s whose turn is outside the loaded page", (collection) => {
    expect(() => parseServerEvent(event({
      kind: "conversation.detail", conversationId: conversation.id, state: "ready",
      detail: { ...conversationDetail, [collection]: [{ ...conversationDetail[collection][0], turnId: "turn-older" }] },
    }))).toThrow("Malformed server event");
  });
  it("accepts cancelled plan steps and rejects unknown plan step statuses", () => {
    const plan = { ...conversationDetail.plans[0], steps: [{ step: "Inspect", status: "completed" }, { step: "Skip", status: "cancelled" }] };
    expect(parseServerEvent({ type: "agent.plan.updated", plan })).toMatchObject({ plan });
    expect(() => parseServerEvent({ type: "agent.plan.updated", plan: { ...plan, steps: [{ step: "Skip", status: "skipped" }] } })).toThrow("Malformed server event");
  });
  it("rejects malformed input and cleared-goal provider discriminants", () => {
    expect(parseServerEvent({
      type: "agent.goal.cleared",
      conversationId: conversation.id,
      source: "codex-native",
    })).toBeTruthy();
    expect(() => parseServerEvent({ type: "agent.input.requested", request: { ...input, providerId: "unknown-provider" } })).toThrow("Malformed server event");
    expect(() => parseServerEvent({ type: "agent.input.requested", request: { ...input, questions: [input.questions[0], { ...input.questions[0] }] } })).toThrow("Malformed server event");
    expect(() => parseServerEvent({ type: "agent.input.requested", request: { ...input, questions: [{ ...input.questions[0], options: [input.questions[0].options[0], { ...input.questions[0].options[0] }] }] } })).toThrow("Malformed server event");
    expect(() => parseServerEvent({ type: "agent.goal.cleared", conversationId: conversation.id, source: "provider-native" })).toThrow("Malformed server event");
  });
  it.each(["agent.text", "agent.reasoning"])("accepts a %s replacement flag only as true", (type) => {
    const streamed = { type, conversationId: conversation.id, runId: "run-1", turnId: "turn-1", text: "Again" };
    expect(parseServerEvent(streamed)).toEqual(streamed);
    expect(parseServerEvent({ ...streamed, replace: true })).toEqual({ ...streamed, replace: true });
    for (const replace of [false, "true", 1, null]) {
      expect(() => parseServerEvent({ ...streamed, replace })).toThrow("Malformed server event");
    }
  });
  it("requires sequenced scope and shell run identities to match their payload", () => {
    const textEvent = {
      type: "agent.text",
      conversationId: conversation.id,
      runId: "run-1",
      turnId: "turn-1",
      text: "Working",
    };
    const frame = (scope: unknown, mutation: unknown): unknown => ({
      type: "runtime.event",
      sync: { runtimeGeneration: "runtime-1", latestSequence: 1 },
      scope,
      event: mutation,
    });
    expect(parseServerEvent(frame({
      kind: "conversation-detail", conversationId: conversation.id,
    }, textEvent))).toBeTruthy();
    expect(() => parseServerEvent(frame({
      kind: "conversation-detail", conversationId: "conversation-2",
    }, textEvent))).toThrow("Malformed server event");
    expect(() => parseServerEvent(frame({ kind: "shell" }, textEvent)))
      .toThrow("Malformed server event");
    expect(() => parseServerEvent({
      type: "conversation.shell.updated",
      conversation: conversationShell,
      runs: [{ ...run, conversationId: "conversation-2" }],
    })).toThrow("Malformed server event");
    expect(() => parseServerEvent({
      type: "conversation.shell.updated",
      conversation: conversationShell,
      runs: [{ ...run, projectId: "project-2" }],
    })).toThrow("Malformed server event");
    expect(parseServerEvent(frame({ kind: "shell" }, {
      type: "conversation.shell.updated",
      conversation: conversationShell,
      runs: [run],
    }))).toBeTruthy();
  });
  it("accepts only turn-owned durable assistant text replacements", () => {
    const assistantMessage = {
      ...conversationDetail.messages[0],
      id: "assistant-replacement",
      role: "assistant",
      content: "Authoritative replacement.",
    };
    const replacement = {
      type: "agent.text.replaced",
      conversationId: conversation.id,
      runId: "run-1",
      turnId: "turn-1",
      message: assistantMessage,
    };
    expect(parseServerEvent(replacement)).toBeTruthy();
    expect(parseServerEvent({ ...replacement, message: null })).toBeTruthy();
    expect(parseServerEvent({ ...replacement, after: "2026-07-28T12:00:32.000Z" })).toBeTruthy();
    expect(() => parseServerEvent({ ...replacement, after: 5 })).toThrow("Malformed server event");
    expect(() => parseServerEvent({
      ...replacement,
      message: { ...assistantMessage, role: "user" },
    })).toThrow("Malformed server event");
    expect(() => parseServerEvent({
      ...replacement,
      message: { ...assistantMessage, turnId: "turn-2" },
    })).toThrow("Malformed server event");
    expect(() => parseServerEvent({
      ...replacement,
      message: { ...assistantMessage, conversationId: "conversation-2" },
    })).toThrow("Malformed server event");
  });
  it("accepts coherent optional terminal assistant messages and legacy identities", () => {
    const terminalAssistantMessage = {
      ...conversationDetail.messages[0],
      id: "terminal-assistant",
      conversationId: conversation.id,
      turnId: "turn-1",
      role: "assistant",
      content: "Durable final answer.",
    };
    const completion = {
      type: "agent.completed",
      conversationId: conversation.id,
      runId: "run-1",
      turnId: "turn-1",
      status: "completed",
      terminalReason: "provider-completed",
      terminalAssistantMessageId: "terminal-assistant",
      terminalAssistantMessage,
    };
    expect(parseServerEvent(completion)).toBeTruthy();
    expect(parseServerEvent({
      ...completion,
      terminalAssistantMessageId: null,
      terminalAssistantMessage: null,
    })).toBeTruthy();
    expect(parseServerEvent({
      type: "agent.completed",
      conversationId: conversation.id,
      runId: "run-1",
      turnId: "turn-1",
      status: "completed",
      terminalReason: "provider-completed",
      terminalAssistantMessageId: terminalAssistantMessage.id,
    })).toBeTruthy();
    expect(parseServerEvent({
      type: "agent.failed",
      conversationId: conversation.id,
      runId: "run-1",
      turnId: "turn-1",
      status: "failed",
      terminalReason: "provider-failed",
      message: "Provider failed.",
      terminalAssistantMessageId: terminalAssistantMessage.id,
      terminalAssistantMessage,
    })).toBeTruthy();
    expect(parseServerEvent({
      type: "agent.failed",
      conversationId: conversation.id,
      runId: "run-1",
      turnId: "turn-1",
      status: "failed",
      terminalReason: "provider-failed",
      message: "Legacy provider failure.",
    })).toBeTruthy();
    expect(() => parseServerEvent({
      ...completion,
      terminalAssistantMessageId: 42,
    })).toThrow("Malformed server event");
    expect(() => parseServerEvent({
      type: "agent.completed",
      conversationId: conversation.id,
      runId: "run-1",
      turnId: "turn-1",
      status: "completed",
      terminalReason: "provider-completed",
      terminalAssistantMessage,
    })).toThrow("Malformed server event");
    for (const terminalAssistantMessage of [
      { ...completion.terminalAssistantMessage, role: "user" },
      { ...completion.terminalAssistantMessage, conversationId: "conversation-2" },
      { ...completion.terminalAssistantMessage, turnId: "turn-2" },
      { ...completion.terminalAssistantMessage, id: "other-assistant" },
    ]) {
      expect(() => parseServerEvent({
        ...completion,
        terminalAssistantMessage,
      })).toThrow("Malformed server event");
    }
  });
  it("binds snapshot conversation runs while preserving project-scoped runs", () => {
    const parseSnapshot = (runs: unknown[]): unknown => parseServerEvent({
      type: "snapshot.updated",
      snapshot: snapshot({ conversations: [conversationShell], runs }),
    });
    expect(parseSnapshot([{ ...run, conversationId: null }])).toBeTruthy();
    expect(() => parseSnapshot([{ ...run, conversationId: "missing" }]))
      .toThrow("Malformed server event");
    expect(() => parseSnapshot([{ ...run, projectId: "project-2" }])).toThrow("Malformed server event");
    expect(parseServerEvent({ type: "snapshot.updated", snapshot: snapshot({ conversations: [conversationShell], activeConversationId: conversation.id }) })).toBeTruthy();
    expect(() => parseServerEvent({ type: "snapshot.updated", snapshot: snapshot({ projects: [project, { ...project }] }) })).toThrow("Malformed server event");
    expect(() => parseServerEvent({ type: "snapshot.updated", snapshot: snapshot({ projects: [project, { ...project, id: "project-2" }], conversations: [conversationShell, { ...conversationShell, projectId: "project-2" }] }) })).toThrow("Malformed server event");
    const invalidCollections = [
      { conversations: [{ ...conversationShell, projectId: "missing" }] }, { runs: [{ ...run, conversationId: null, projectId: "missing" }] },
      { providers: [provider, { ...provider }] }, { runs: [run, { ...run }] }, { backendProfiles: [backendProfile, { ...backendProfile }] },
      { maintenanceOperations: [operation, { ...operation }] }, { backendDefaults: [backendDefault, { ...backendDefault }] },
      { backendDefaults: [{ ...backendDefault, scope: "project", projectId: "22222222-2222-4222-8222-222222222222" }] },
    ];
    for (const invalid of invalidCollections) expect(() => parseServerEvent({ type: "snapshot.updated", snapshot: snapshot(invalid) })).toThrow("Malformed server event");
    const invalidActiveStates = [
      { activeProjectId: "missing" }, { activeConversationId: "missing" },
      { projects: [project, { ...project, id: "project-2" }], conversations: [conversationShell], activeProjectId: "project-2", activeConversationId: conversation.id },
    ];
    for (const active of invalidActiveStates) expect(() => parseServerEvent({ type: "snapshot.updated", snapshot: snapshot(active) })).toThrow("Malformed server event");
  });
  it("accepts only ordered, unique, structurally safe prompt presets", () => {
    const parsePresets = (promptPresets: unknown[]): unknown => parseServerEvent({
      type: "snapshot.updated",
      snapshot: snapshot({ promptPresets }),
    });
    expect(parsePresets([promptPreset])).toBeTruthy();
    expect(() => parsePresets([
      promptPreset,
      { ...promptPreset, position: 1 },
    ])).toThrow("Malformed server event");
    expect(() => parsePresets([{ ...promptPreset, position: 1 }]))
      .toThrow("Malformed server event");
    expect(() => parsePresets([{
      ...promptPreset,
      filesystemPath: "/private/context.txt",
    }])).toThrow("Malformed server event");
  });
  it("accepts only unique, structurally safe, bounded tasks", () => {
    const todo = {
      id: "22222222-2222-4222-8222-222222222222",
      title: "Write the release notes",
      note: "",
      priority: null,
      dueDate: null,
      dueTime: null,
      projectId: null,
      completedAt: null,
      conversationId: null,
      linkedAt: null,
      createdAt: checkedAt,
      updatedAt: checkedAt,
    };
    const parseTodos = (todos: unknown): unknown => parseServerEvent({
      type: "snapshot.updated",
      snapshot: snapshot({ todos }),
    });
    expect(parseTodos([todo, { ...todo, id: "33333333-3333-4333-8333-333333333333", priority: "urgent", dueDate: "2026-10-13", dueTime: "15:00", projectId: "project-1", linkedAt: checkedAt }])).toBeTruthy();
    const todosUpdated = (todos: unknown): unknown => parseServerEvent({
      type: "runtime.event",
      sync: { runtimeGeneration: "runtime-1", latestSequence: 1 },
      scope: { kind: "shell" },
      event: { type: "todos.updated", todos },
    });
    expect(todosUpdated([todo])).toBeTruthy();
    expect(() => todosUpdated([{ ...todo, dueTime: "15:00" }])).toThrow("Malformed server event");
    expect(() => todosUpdated({ length: 0 })).toThrow("Malformed server event");
    expect(parseServerEvent({ type: "snapshot.updated", snapshot: snapshot() })).toBeTruthy();
    for (const invalid of [
      [todo, { ...todo }],
      [{ ...todo, dueDate: "2026-02-30" }],
      [{ ...todo, dueTime: "15:00" }],
      [{ ...todo, dueDate: "2026-10-13", dueTime: "24:00" }],
      [{ ...todo, linkedAt: "now" }],
      [{ ...todo, priority: "soon" }],
      [{ ...todo, title: "" }],
      [{ ...todo, filesystemPath: "/private/context.txt" }],
      Array.from({ length: 401 }, (_, index) => ({ ...todo, id: `${String(index).padStart(8, "0")}-2222-4222-8222-222222222222` })),
      Array.from({ length: 100 }, (_, index) => ({ ...todo, id: `${String(index).padStart(8, "0")}-2222-4222-8222-222222222222`, note: "\u0001".repeat(2_000) })),
      { length: 0 },
    ]) expect(() => parseTodos(invalid)).toThrow("Malformed server event");
    expect(parseServerEvent(event({ kind: "todo.started", conversationId: conversation.id }))).toBeTruthy();
    expect(() => parseServerEvent(event({ kind: "todo.started" }))).toThrow("Malformed server event");
  });
  it("rejects mismatched and duplicate event-local identities", () => {
    const skill = workflow.skills[0]; const attachment = conversationDetail.messages[0].attachments[0];
    const duplicateEvents = [
      { type: "conversation.shell.updated", conversation: conversationShell, runs: [run, { ...run }] },
      { type: "conversation.message.persisted", message: { ...conversationDetail.messages[0], attachments: [attachment, { ...attachment }] } },
      { type: "provider.maintenance.updated", providers: [maintenance, { ...maintenance }] },
      event({ kind: "provider.maintenance", providers: [maintenance, { ...maintenance }] }),
      event({ kind: "project.actions", actions: [{ id: "test", label: "Test", command: "npm test", preview: false }, { id: "test", label: "Duplicate", command: "npm test", preview: false }] }),
      event({ kind: "agent.workflow", workflow: { ...workflow, skills: [skill, { ...skill }] } }), event({ kind: "agent.workflow", workflow: { ...workflow, goals: [workflow.goals[0], { ...workflow.goals[0] }] } }), event({ kind: "agent.skills", conversationId: conversation.id, skills: [skill, { ...skill }], skillDiscovery: workflow.skillDiscovery }),
      event({ kind: "duo.pending", launchIds: ["launch-1", "launch-1"], hasMore: false }),
    ];
    for (const malformed of duplicateEvents) expect(() => parseServerEvent(malformed)).toThrow("Malformed server event");
    expect(() => parseServerEvent(event({ kind: "agent.workflow", workflow: { ...workflow, goals: [{ ...workflow.goals[0], conversationId: "conversation-2" }] } }))).toThrow("Malformed server event");
    expect(() => parseServerEvent(event({ kind: "agent.skills", conversationId: conversation.id, skills: [{ ...skill, conversationId: "conversation-2" }], skillDiscovery: workflow.skillDiscovery }))).toThrow("Malformed server event");
  });
  it("accepts shell-scoped watcher events, results, links and wake summaries", () => {
    const projectId = "11111111-1111-4111-8111-111111111111";
    const watcherId = "22222222-2222-4222-8222-222222222222";
    const watchedId = "33333333-3333-4333-8333-333333333333";
    const link = {
      id: "44444444-4444-4444-8444-444444444444", watcherConversationId: watcherId, watchedConversationId: watchedId,
      projectId, preset: "reviewer", instructions: "", privateConnect: "inherit", delivery: "manual", readOnly: true, status: "watching",
      sharing: { brief: true, activities: true, changedFiles: true, partialReplies: false },
      budgets: { wakesPerWatchedTurn: 30, cooldownSeconds: 45, digestKiB: 24, contextReadsPerWake: 4 },
      pauseReason: null, pauseDetail: null, detachedReason: null, watchedTurnId: null,
      counters: { wakesThisTurn: 0, wakeAllowance: 30, wakesTotal: 0, eventsSeen: 0, eventsPending: 0, findingsTotal: 0 },
      lastWakeAt: null, quietSince: null, feedRevision: 0, latest: null, latestFindingAt: null, createdAt: checkedAt, updatedAt: checkedAt,
    };
    const shells = [watcherId, watchedId].map((id) => ({ ...conversationShell, id, projectId }));
    const withWatchers = (watchers: unknown, conversations: unknown[] = shells): unknown => parseServerEvent({
      type: "snapshot.updated",
      snapshot: snapshot({ projects: [{ ...project, id: projectId }], activeProjectId: projectId, conversations, watchers }),
    });
    expect(withWatchers([link])).toBeTruthy();
    expect(withWatchers([])).toBeTruthy();
    for (const invalid of [
      [link, { ...link }],
      [{ ...link, projectId: "55555555-5555-4555-8555-555555555555" }],
      [{ ...link, status: "paused" }],
      [{ ...link, watchedConversationId: watcherId }],
    ]) expect(() => withWatchers(invalid)).toThrow("Malformed server event");
    expect(() => withWatchers([link], [])).toThrow("Malformed server event");

    const frame = (scope: unknown, mutation: unknown): unknown => ({
      type: "runtime.event", sync: { runtimeGeneration: "runtime-1", latestSequence: 1 }, scope, event: mutation,
    });
    const live = {
      type: "watcher.live", linkId: link.id, watcherConversationId: watcherId, turnId: "turn-1",
      phase: "searching", label: null, at: checkedAt,
    };
    for (const mutation of [{ type: "watcher.link.updated", link }, { type: "watcher.link.removed", linkId: link.id }, live]) {
      expect(parseServerEvent(frame({ kind: "shell" }, mutation))).toBeTruthy();
      expect(() => parseServerEvent(frame({ kind: "conversation-detail", conversationId: watcherId }, mutation)))
        .toThrow("Malformed server event");
    }
    expect(() => parseServerEvent(frame({ kind: "shell" }, { ...live, phase: "editing" }))).toThrow("Malformed server event");

    const item = {
      wakeId: "66666666-6666-4666-8666-666666666666", sequence: 1, watcherTurnId: "turn-1", watchedTurnId: null,
      trigger: "manual", outcome: "silent", state: "settled", eventsCovered: 0, itemsTruncated: 0, itemsOmitted: 0,
      guardState: null, guardPaths: [], finding: null, delivery: null, createdAt: checkedAt, settledAt: checkedAt, resolvedBySequence: null, commandsDeclined: 0,
    };
    expect(parseServerEvent(event({ kind: "watcher.link", link }))).toBeTruthy();
    expect(parseServerEvent(event({ kind: "watcher.feed", linkId: link.id, feedRevision: 1, items: [item], next: null }))).toBeTruthy();
    expect(parseServerEvent(event({
      kind: "watcher.delivery", linkId: link.id, wakeId: item.wakeId,
      delivery: { mode: null, state: "dismissed", detail: null, at: checkedAt },
    }))).toBeTruthy();
    for (const invalid of [
      { kind: "watcher.link", link: { ...link, preset: "auditor" } },
      { kind: "watcher.feed", linkId: link.id, feedRevision: 1, items: [{ ...item, state: "running" }], next: null },
      { kind: "watcher.delivery", linkId: link.id, wakeId: item.wakeId, delivery: { mode: "queue", state: "dismissed", detail: null, at: checkedAt } },
    ]) expect(() => parseServerEvent(event(invalid))).toThrow("Malformed server event");

    const ready = (detail: Record<string, unknown>) => event({
      kind: "conversation.detail", conversationId: conversation.id, state: "ready", detail: { ...conversationDetail, ...detail },
    });
    const summary = {
      wakeId: item.wakeId, turnId: "turn-1", sequence: 1, trigger: "manual", outcome: null,
      eventsCovered: 3, itemsTruncated: 0, itemsOmitted: 1, guardState: null,
    };
    expect(parseServerEvent(ready({ watcherWakes: [summary] }))).toBeTruthy();
    expect(() => parseServerEvent(ready({ watcherWakes: [{ ...summary, turnId: "turn-9" }] }))).toThrow("Malformed server event");
    expect(() => parseServerEvent(ready({ watcherWakes: [summary, { ...summary }] }))).toThrow("Malformed server event");
    const read = {
      targetMessageId: "message-1", targetTurnId: "turn-1", sourceConversationId: watchedId,
      sourceConversationTitle: "Main chat", sourceState: "available", access: "watched",
      listedTurns: false, turnIds: [], firstReadAt: checkedAt, lastReadAt: checkedAt,
    };
    expect(parseServerEvent(ready({ contextReads: [read] }))).toBeTruthy();
  });
});
describe("compact on return projections", () => {
  const usage = conversationDetail.usage[0]!;
  const promptCache = { lastRequestStartedAt: checkedAt, lifetimeMs: 300_000, source: "configured" };
  const usageEvent = (value: unknown): unknown => ({ type: "agent.usage", usage: value });
  const shellEvent = (shell: unknown): unknown => ({ type: "conversation.shell.updated", conversation: shell, runs: [] });
  const settingsEvent = (settings: unknown): unknown => ({
    type: "snapshot.updated",
    snapshot: { projects: [], conversations: [], runs: [], providers: [], settings, activeProjectId: null, activeConversationId: null },
  });

  it("accepts prompt cache facts on live and persisted usage and keeps them optional", () => {
    expect(parseServerEvent(usageEvent(usage))).toMatchObject({ type: "agent.usage" });
    for (const facts of [
      promptCache,
      { lastRequestStartedAt: null, lifetimeMs: null, source: "assumed" },
      { ...promptCache, source: "reported", lifetimeMs: 3_600_000 },
    ]) {
      expect(parseServerEvent(usageEvent({ ...usage, promptCache: facts }))).toMatchObject({ usage: { promptCache: facts } });
    }
    expect(parseServerEvent(event({
      kind: "conversation.detail", conversationId: conversation.id, state: "ready",
      detail: { ...conversationDetail, usage: [{ ...usage, promptCache }] },
    }))).toMatchObject({ type: "request.result" });
  });

  it.each([
    ["source", { ...promptCache, source: "guessed" }],
    ["lifetime", { ...promptCache, lifetimeMs: -1 }],
    ["fractional lifetime", { ...promptCache, lifetimeMs: 1.5 }],
    ["timestamp", { ...promptCache, lastRequestStartedAt: "soon" }],
    ["missing field", { lifetimeMs: 300_000, source: "configured" }],
    ["shape", "5m"],
  ])("rejects malformed prompt cache %s", (_label, facts) => {
    expect(() => parseServerEvent(usageEvent({ ...usage, promptCache: facts }))).toThrow("Malformed server event");
  });

  it("accepts the compacting state on shells and keeps it optional", () => {
    expect(parseServerEvent(shellEvent(conversationShell))).toMatchObject({ type: "conversation.shell.updated" });
    for (const compaction of [
      { state: "idle", trigger: null, startedAt: null },
      { state: "compacting", trigger: "on-return", startedAt: checkedAt },
      { state: "compacting", trigger: "manual", startedAt: checkedAt },
    ]) {
      expect(parseServerEvent(shellEvent({ ...conversationShell, compaction })))
        .toMatchObject({ conversation: { compaction } });
    }
  });

  it.each([
    ["unknown state", { state: "running", trigger: null, startedAt: null }],
    ["idle with a trigger", { state: "idle", trigger: "manual", startedAt: null }],
    ["idle with a start", { state: "idle", trigger: null, startedAt: checkedAt }],
    ["compacting without a trigger", { state: "compacting", trigger: null, startedAt: checkedAt }],
    ["compacting without a start", { state: "compacting", trigger: "on-return", startedAt: null }],
    ["unknown trigger", { state: "compacting", trigger: "automatic", startedAt: checkedAt }],
    ["unreadable start", { state: "compacting", trigger: "manual", startedAt: "now" }],
  ])("rejects a shell compaction state with %s", (_label, compaction) => {
    expect(() => parseServerEvent(shellEvent({ ...conversationShell, compaction }))).toThrow("Malformed server event");
  });

  it("accepts the compact on return setting and settings from older runtimes", () => {
    expect(defaultSettings.compactOnReturn).toBe("offer");
    for (const compactOnReturn of ["offer", "never"]) {
      expect(parseServerEvent(settingsEvent({ ...defaultSettings, compactOnReturn }))).toMatchObject({ type: "snapshot.updated" });
    }
    const { compactOnReturn: _setting, ...legacy } = defaultSettings;
    expect(parseServerEvent(settingsEvent(legacy))).toMatchObject({ type: "snapshot.updated" });
    expect(() => parseServerEvent(settingsEvent({ ...defaultSettings, compactOnReturn: "always" }))).toThrow("Malformed server event");
  });
});

describe("chat group change results", () => {
  const changed = (snoozed: unknown, previous: unknown = null, current: unknown = null): unknown => ({
    type: "request.result",
    requestId: "request-1",
    result: { kind: "conversation.group.changed", snoozed, previous, current },
  });

  it("accepts a change with or without a snoozed chat and rejects a malformed one", () => {
    expect(parseServerEvent(changed(null))).toMatchObject({ result: { snoozed: null } });
    const snoozed = { conversationId: "chat-1", groupId: "group-1", until: "2026-12-30T09:00:00.000Z" };
    expect(parseServerEvent(changed(snoozed))).toMatchObject({ result: { snoozed } });
    for (const malformed of [
      undefined,
      "chat-1",
      { conversationId: "chat-1", until: "2026-12-30T09:00:00.000Z" },
      { conversationId: "chat-1", groupId: "group-1", until: 5 },
    ]) {
      expect(() => parseServerEvent(changed(malformed))).toThrow("Malformed server event");
    }
  });

  it("accepts the group as it was before the change and rejects an incomplete one", () => {
    const previous = { group: { id: "group-1", name: "Checks" }, members: [{ conversationId: "chat-1", order: 1.5 }] };
    expect(parseServerEvent(changed(null, previous))).toMatchObject({ result: { previous } });
    for (const malformed of [undefined, { ...previous, members: [] }, { ...previous, members: [{ conversationId: "chat-1" }] }]) {
      expect(() => parseServerEvent({
        type: "request.result",
        requestId: "request-1",
        result: { kind: "conversation.group.changed", snoozed: null, previous: malformed, current: null },
      })).toThrow("Malformed server event");
    }
  });

  it("accepts the group the chats are in after the change and rejects a malformed one", () => {
    const current = { id: "group-1", name: "Checks" };
    expect(parseServerEvent(changed(null, null, current))).toMatchObject({ result: { current } });
    for (const malformed of ["group-1", { id: "group-1" }, { ...current, name: "two\nlines" }, { ...current, order: 1 }]) {
      expect(() => parseServerEvent(changed(null, null, malformed))).toThrow("Malformed server event");
    }
  });
});
