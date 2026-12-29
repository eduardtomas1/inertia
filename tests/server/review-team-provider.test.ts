import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { providerDriftEnvironment, providerDriftEnvironmentDirectories } from "../../scripts/provider-drift-environment.mjs";
import { RuntimeStore } from "../../src/server/database";
import * as environment from "../../src/server/environment";
import { isolatedProviderConversationId } from "../../src/server/provider/contracts";
import { openCodePermissions, openCodeWatcherCommandAllowed } from "../../src/server/provider/opencode-host-tools";
import { openCode2Permissions } from "../../src/server/provider/opencode2-support";
import type { AppSnapshot, ServerEvent } from "../../src/shared/contracts";
import { combinedReviewFindings, reviewTeamInspectionSchema, reviewTeamStateSchema, reviewTeamWriterDraftSchema } from "../../src/shared/review-teams";
import { finding, other, writeReviewTeamProvider } from "../helpers/review-team-provider";
import { npmPackumentResponse } from "../support/npm-registry-packument";
import { reviewer } from "../support/review-team-fixture";
import { loadConversationDetail } from "../support/runtime-conversation-detail";
import { connectRuntime } from "../support/runtime-event-queue";
import { refreshRuntimeRootGitAuthority, requestRuntimeGit } from "../support/runtime-git-request";
import { RuntimeTestCleanup } from "../support/runtime-test-cleanup";
import { SecureFileTestBroker } from "../support/secure-file-test-broker";
import { startTestRuntime } from "../support/test-runtime";
import { nativeProviderRunInput } from "./model-route-fixture";

const cleanup = new RuntimeTestCleanup();
afterEach(async () => {
  try {
    await cleanup.close();
  } finally {
    vi.restoreAllMocks();
  }
});

it("denies every OpenCode tool including the watcher read and command exceptions", () => {
  const input = {
    ...nativeProviderRunInput({
      providerId: "opencode", conversationId: isolatedProviderConversationId("chat", "review"),
      cwd: process.cwd(), prompt: "Review this diff.", interactionMode: "plan", access: "supervised",
    }),
    readOnlyProfile: "watcher" as const, toolPolicy: "none" as const,
  };
  expect(openCodePermissions(input.access, input.interactionMode, input.readOnlyProfile, input.toolPolicy)).toEqual([
    { permission: "*", pattern: "*", action: "deny" },
  ]);
  expect(openCodeWatcherCommandAllowed("bash", { metadata: { command: "pwd" } }, input)).toBe(false);
  expect(openCodePermissions(input.access, input.interactionMode, input.readOnlyProfile)).toContainEqual({
    permission: "read", pattern: "*", action: "allow",
  });
  expect(openCode2Permissions({
    input, providerNativeToolsAvailable: true, executable: "opencode", environment: {}, callbacks: {},
  })).toEqual([{ action: "*", resource: "*", effect: "deny" }]);
});

it("uses discovered capabilities to launch mock reviewers over the normal runtime socket without creating a writer turn", async () => {
  const root = await mkdtemp(join(tmpdir(), "inertia-review-team-provider-"));
  cleanup.directories.push(root);
  const workspace = join(root, "workspace");
  const bin = join(root, "provider-bin");
  const data = join(root, "data");
  const receipts = join(root, "reviews");
  const env = providerDriftEnvironment(join(root, "profile"), {
    PATH: [bin, dirname(process.execPath)].join(delimiter),
    SystemRoot: process.env.SystemRoot, COMSPEC: process.env.COMSPEC, PATHEXT: process.env.PATHEXT,
  });
  for (const dir of [workspace, bin, data, receipts, ...providerDriftEnvironmentDirectories(env)]) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
  }
  const binary = writeReviewTeamProvider(bin, receipts);
  vi.spyOn(environment, "providerEnvironment").mockResolvedValue({ env, pathEntries: [bin] });
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => npmPackumentResponse("0.124.0"));
  const file = join(workspace, "sample.ts");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: workspace, windowsHide: true });
  git("init", "--quiet", "-b", "main");
  await writeFile(file, "const tokens = [];\n");
  git("add", "sample.ts");
  git("-c", "user.name=Inertia", "-c", "user.email=test@example.com", "-c", "commit.gpgSign=false", "commit", "-qm", "Base");
  await writeFile(file, "const tokens = [];\nconst first = tokens[0].trim();\nconst count = tokens.length;\n");
  const store = new RuntimeStore(join(data, "inertia.sqlite"), workspace);
  const project = store.createProject("Parser", workspace);
  const chat = store.createConversation(project.id, "Review");
  store.close();

  const runtime = await startTestRuntime({
    dataDirectory: data, defaultWorkspacePath: workspace, enableProviders: true, codexBinaryPath: binary,
    runtimeGenerationId: "00000000-0000-4000-8000-000000000001:1", systemBootId: "test:00000000-0000-4000-8000-000000000001",
    secureFiles: new SecureFileTestBroker(),
  });
  cleanup.runtimes.push(runtime);
  const { socket, events } = await connectRuntime(runtime.websocketUrl);
  try {
    const ready = (snapshot: AppSnapshot) => snapshot.providers.some(({ id, canRun, models, metadataState }) =>
      id === "codex" && canRun && metadataState.models.freshness === "fresh" && models.length === 2);
    const welcome = await events.next((event): event is Extract<ServerEvent, { type: "server.welcome" }> => event.type === "server.welcome");
    if (!ready(welcome.snapshot)) await events.next((event): event is Extract<ServerEvent, { type: "snapshot.updated" }> =>
      event.type === "snapshot.updated" && ready(event.snapshot), "the mock Codex catalog");
    const scope = { projectId: project.id, conversationId: chat.id };
    const deadline = Date.now() + 40_000;
    const repository = await refreshRuntimeRootGitAuthority(socket, events, scope, deadline);
    const request = async (type: string, payload: object, result = "state") =>
      (await requestRuntimeGit(socket, events, `review.team.${type}`, payload, `review.team.${result}`, deadline)).result;
    const members = [reviewer("codex", "atlas", "Atlas", "Correctness"), reviewer("codex", "comet", "Comet", "Edge cases")];
    const saved = reviewTeamStateSchema.parse(await request("save", { ...scope, repositoryPath: ".", draft: { name: "Parser team", members } }));
    const { id, revision } = saved.teams[0]!;
    const { pin } = reviewTeamInspectionSchema.parse(await request("inspect", { ...repository, source: { kind: "changes" } }, "inspection"));
    expect(pin).not.toBeNull();
    const runId = crypto.randomUUID();
    const { report } = reviewTeamStateSchema.parse(await request("start", {
      ...repository, team: { id, revision }, expected: pin, runId, expectedClaudeBudgetUsd: null,
    }));
    expect(report?.reviewers).toMatchObject([{ status: "completed", modelReported: true }, { status: "completed", modelReported: true }]);
    const files = await readdir(receipts);
    expect(files).toHaveLength(2);
    for (const name of files) {
      expect(JSON.parse(await readFile(join(receipts, name), "utf8"))).toMatchObject({
        sandbox: "read-only", policy: { type: "readOnly", networkAccess: false }, tools: [],
        roots: [], environments: [], capabilityRoots: [],
        config: {
          "features.shell_tool": false, "features.unified_exec": false, "features.view_image": false,
          "features.multi_agent": false, "features.plugins": false, "features.hooks": false,
          "tools.update_plan.enabled": false, web_search: "disabled", mcp_servers: { external: { enabled: false } },
        },
      });
    }
    expect(combinedReviewFindings(report!).map(({ title }) => title)).toEqual([finding, other]);
    const draft = reviewTeamWriterDraftSchema.parse(await request("draft", { ...repository, runId, findings: [0] }, "draft"));
    expect(draft.text).toContain(finding);
    expect(draft.text).not.toContain(other);
    const detail = await loadConversationDetail(socket, events, chat.id);
    expect(detail.agentTurns).toHaveLength(0);
    expect(detail.messages).toHaveLength(0);
  } finally {
    socket.terminate();
  }
}, 60_000);
