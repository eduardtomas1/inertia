import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";

import { RuntimeStore } from "../../src/server/database";
import { repositoryMetadataMarkerIdentity } from "../../src/server/git/paths";
import { providerRunTerminal } from "../../src/server/provider/contracts";
import type { ProviderRunCallbacks, ProviderRunInput, ProviderRunResult } from "../../src/server/providers";
import { BackendProfileController } from "../../src/server/runtime/backends/backend-profile-controller";
import { createReviewTeamCommandHandler } from "../../src/server/runtime/commands/review-team-commands";
import { repositoryAuthorityBinding } from "../../src/server/runtime/commands/source-control-authority";
import { IsolatedRunController, type IsolatedRunProviderRuntime } from "../../src/server/runtime/reviews/isolated-run-controller";
import { reviewFailureMessage } from "../../src/server/runtime/reviews/review-team-routes";
import { SecureFileAuthorityRegistry } from "../../src/server/runtime/secure-file-authorities";
import { clientCommandSchema, type ProviderInfo, type ServerEvent } from "../../src/shared/contracts";
import { serverEventSchema } from "../../src/shared/contracts/server-event-schema";
import { defaultProjectPreferences } from "../../src/shared/project-preference-defaults";
import {
  combinedReviewFindings, MAX_TEAM_REVIEW_BYTES, reviewTeamInspectionSchema, reviewTeamReportSchema, reviewTeamStateSchema, reviewTeamWriterDraftSchema,
  type ReviewPin, type ReviewSource, type ReviewTeamDraft,
} from "../../src/shared/review-teams";
import { releaseReport, releaseTeam, reviewer, reviewFinding } from "../support/review-team-fixture";
import { SecureFileTestBroker } from "../support/secure-file-test-broker";
import { turnControllerTestProviderInfo } from "../support/turn-controller-runtime";
import { resolveNativeModelRoute } from "./model-route-fixture";

const reply = JSON.stringify({ summary: "Review complete", findings: [reviewFinding] });

class ReviewProvider implements IsolatedRunProviderRuntime {
  readonly inputs: ProviderRunInput[] = [];
  readonly callbacks: ProviderRunCallbacks[] = [];
  readonly pending = new Map<string, (result: ProviderRunResult) => void>();
  readonly admissionProblem = vi.fn((_input: ProviderRunInput): string | null => null);
  readonly resolveModelRoute = resolveNativeModelRoute;
  readonly harnessIdFor = (input: ProviderRunInput) => input.harnessId;

  run(input: ProviderRunInput, callbacks: ProviderRunCallbacks): Promise<ProviderRunResult> {
    this.inputs.push(input);
    this.callbacks.push(callbacks);
    return new Promise((resolve) => this.pending.set(input.conversationId, resolve));
  }

  finish(index: number, text = reply, status: ProviderRunResult["status"] = "completed", executedModel?: string | null, error?: string) {
    const input = this.inputs[index]!;
    this.pending.get(input.conversationId)!({
      ...providerRunTerminal(input, status), text, textTruncated: false, exitCode: status === "failed" ? 1 : 0, error,
      signal: null, cleanupConfirmed: true, ...(executedModel === null ? {} : { executedModel: executedModel ?? input.model }),
    });
    this.pending.delete(input.conversationId);
  }

  isRunning(id: string) { return this.pending.has(id); }
  ownsRun(id: string, identity: { runId: string; turnId: string }) {
    return this.pending.has(id) && this.inputs.some((input) =>
      input.conversationId === id && input.runId === identity.runId && input.turnId === identity.turnId);
  }

  async stopOwned(id: string, identity: { runId: string; turnId: string }) {
    if (!this.ownsRun(id, identity)) return "identity-mismatch" as const;
    this.finish(this.inputs.findIndex((input) => input.conversationId === id), "", "cancelled");
    return "settled" as const;
  }
}

function gitIn(cwd: string) {
  return (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true }).trim();
}

let baseRepository: string;
beforeAll(async () => {
  baseRepository = await mkdtemp(join(tmpdir(), "inertia-review-base-"));
  const git = gitIn(baseRepository);
  git("init", "--quiet", "--template=", "-b", "feature");
  git("config", "user.name", "Inertia");
  git("config", "user.email", "test@example.com");
  git("config", "commit.gpgSign", "false");
  git("config", "core.autocrlf", "false");
  await writeFile(join(baseRepository, "parser.ts"), "export const parse = () => null;\n");
  git("add", "parser.ts");
  git("commit", "--quiet", "-m", "Base");
  git("branch", "base");
});
afterAll(async () => {
  if (baseRepository) await rm(baseRepository, { recursive: true, force: true });
});

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

function fakeSocket(): WebSocket {
  return Object.assign(new EventEmitter(), { readyState: WebSocket.OPEN }) as unknown as WebSocket;
}

async function fixture(extraProviders: ProviderInfo[] = []) {
  const directory = await mkdtemp(join(tmpdir(), "inertia-review-team-"));
  const workspace = join(directory, "workspace");
  const file = join(workspace, "parser.ts");
  const git = gitIn(workspace);
  await cp(baseRepository, workspace, { recursive: true });
  await writeFile(file, "export const parse = (input: string[]) => input[0].trim();\n");

  const store = new RuntimeStore(join(directory, "review.sqlite"), workspace, { recoverInterruptedRuns: false });
  const project = store.createProject("Parser", workspace);
  const chat = store.createConversation(project.id, "Review the parser");
  const scope = { projectId: project.id, conversationId: chat.id, repositoryPath: "." };
  const providers = new ReviewProvider();
  const isolatedRuns = new IsolatedRunController<WebSocket>(store, providers, directory, vi.fn());
  cleanup.push(async () => {
    await isolatedRuns.dispose();
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  const codex = turnControllerTestProviderInfo();
  const claude: ProviderInfo = {
    ...turnControllerTestProviderInfo(), id: "claude", label: "Claude",
    capabilityContract: { ...codex.capabilityContract!, harnessId: "claude-agent-sdk" },
    models: [{ ...codex.models[0]!, id: "atlas", label: "Atlas", fastMode: undefined }],
  };
  const backendProfileController = BackendProfileController.open({ store });
  const inventory = [codex, claude, ...extraProviders];
  backendProfileController.profiles(inventory);
  const socket = fakeSocket();
  const secureFiles = new SecureFileTestBroker();
  const secureFileAuthorities = new SecureFileAuthorityRegistry(secureFiles);
  const authorityRef = await secureFileAuthorities.issue(
    socket, "git-repository", repositoryAuthorityBinding(project.id, chat.id, workspace, ".", await repositoryMetadataMarkerIdentity(workspace)),
    await secureFiles.authorizeRoot(workspace),
  );
  const responses = new Map<string, unknown>();
  const isActive = vi.fn(() => false);
  const lifetime = new AbortController();
  const refreshProviderAccount = vi.fn((_id: ProviderInfo["id"]): Promise<void> => Promise.resolve());
  const handler = createReviewTeamCommandHandler({
    store, isolatedRuns, providers, secureFiles, secureFileAuthorities, backendProfileController,
    providerInfo: () => inventory, refreshProviderAccount, workspacePath: () => workspace,
    enableProviders: true, lifetimeSignal: lifetime.signal, turns: { isActive },
    send(_socket, event: ServerEvent) {
      expect(serverEventSchema.safeParse(event).success).toBe(true);
      if (event.type === "request.result") responses.set(event.requestId, event.result);
    },
  });
  const command = async (type: string, extra: object = {}, owner = socket) => {
    const requestId = crypto.randomUUID();
    const result = await handler(owner, clientCommandSchema.parse({ type: `review.team.${type}`, requestId, payload: { ...scope, ...extra } }));
    expect(result).toBe("handled");
    return responses.get(requestId);
  };
  const saved = async (count = 1) => {
    const draft: ReviewTeamDraft = { name: releaseTeam.name, members: releaseTeam.members.map((member) => ({ ...member, count })) };
    const state = reviewTeamStateSchema.parse(await command("save", { draft }));
    const { id, revision } = state.teams[0]!;
    return { id, revision };
  };
  const inspect = async (source: ReviewSource = { kind: "changes" }) =>
    reviewTeamInspectionSchema.parse(await command("inspect", { authorityRef, source }));
  const payload = (team: { id: string; revision: number }, expected: ReviewPin) =>
    ({ authorityRef, team, expected, runId: crypto.randomUUID(), expectedClaudeBudgetUsd: project.preferences?.claudeMaxBudgetUsd ?? null });
  const read = async () => reviewTeamStateSchema.parse(await command("read"));
  return {
    providers, file, git, workspace, directory, store, scope, command, isolatedRuns, saved, inspect, read, payload, authorityRef,
    codex, claude, backendProfileController, isActive, socket, lifetime, secureFileAuthorities, refreshProviderAccount,
  };
}

describe("review team runtime", () => {
  it("runs three plus three in parallel on a single complete snapshot, preserves failures, and drafts only the chosen issue", async () => {
    const runtime = await fixture();
    const { inspect, saved, payload, command, read, providers, file, workspace, isolatedRuns } = runtime;
    await writeFile(join(workspace, "notes.txt"), "A new file\n");
    const plan = payload(await saved(3), (await inspect()).pin!);
    expect(plan.expected.files).toBe(2);
    const completion = command("start", plan);
    await vi.waitFor(() => expect(providers.pending.size).toBe(6), { timeout: 10_000 });
    expect(runtime.refreshProviderAccount.mock.calls).toEqual([["codex"], ["claude"]]);
    expect(providers.admissionProblem).toHaveBeenCalledTimes(6);
    expect(isolatedRuns.activeReviewers()).toBe(6);
    expect(new Set(providers.inputs.map((input) => input.conversationId)).size).toBe(6);
    expect(new Set(providers.inputs.map((input) => input.cwd)).size).toBe(6);
    expect(new Set(providers.inputs.map((input) => input.prompt.split("Complete Git diff\n\n")[1])).size).toBe(1);
    expect(providers.inputs.map((input) => input.model).sort()).toEqual(["atlas", "atlas", "atlas", "gpt-test", "gpt-test", "gpt-test"]);
    for (const input of providers.inputs) {
      expect(input).toMatchObject({
        interactionMode: "plan", access: "supervised", readOnlyProfile: "watcher", toolPolicy: "none", reasoningEffort: "high",
      });
      expect(input.cwd).not.toContain(workspace);
      expect(input.conversationId).not.toBe(runtime.scope.conversationId);
      expect(providers.callbacks[providers.inputs.indexOf(input)]?.hostTools).toBeUndefined();
      expect(input.sessionId).toBeUndefined();
      expect(input.prompt).toContain(plan.expected.fingerprint);
      expect(input.prompt).toContain("+A new file");
      expect(input.prompt).toContain("+export const parse");
    }
    await expect(command("start", { ...plan, runId: crypto.randomUUID() })).rejects.toThrow("already running");
    providers.finish(0, JSON.stringify({
      summary: "Two issues", findings: [reviewFinding, { ...reviewFinding, title: "Other finding", severity: "low" }],
    }));
    await vi.waitFor(async () => {
      const current = await read();
      expect(current.activeRunId).toBe(plan.runId);
      expect(current.report?.reviewers.filter(({ status }) => status === "completed")).toHaveLength(1);
    });
    const selection = { authorityRef: plan.authorityRef, runId: plan.runId, findings: [0] };
    await expect(command("draft", selection)).rejects.toThrow("finish");
    providers.finish(1);
    providers.finish(2, reply, "completed", null);
    providers.finish(3, "not JSON");
    providers.finish(4, "", "failed");
    providers.finish(5, reply, "completed", "another-model");
    const { report, activeRunId } = reviewTeamStateSchema.parse(await completion);
    expect(activeRunId).toBeNull();
    expect(isolatedRuns.activeReviewers()).toBe(0);
    expect(report?.reviewers.filter((item) => item.status === "failed")).toHaveLength(3);
    expect(report?.reviewers.filter((item) => item.status === "completed" && item.modelReported)).toHaveLength(2);
    expect(report?.reviewers).toContainEqual({ status: "failed", message: expect.stringContaining("different model") });
    expect(combinedReviewFindings(report!)).toMatchObject([{ title: reviewFinding.title, sources: expect.any(Array) }, { title: "Other finding" }]);
    expect(combinedReviewFindings(report!)[0]?.sources).toHaveLength(3);
    const draft = reviewTeamWriterDraftSchema.parse(await command("draft", selection));
    expect(draft.conversationId).toBe(runtime.scope.conversationId);
    expect(draft.text).toContain(plan.expected.head);
    expect(draft.text).toContain(reviewFinding.title);
    expect(draft.text).not.toContain("Other finding");
    expect(providers.inputs).toHaveLength(6);
    expect(await readFile(file, "utf8")).toContain("input[0]");
    await writeFile(file, "export const parse = () => 1;\n");
    await expect(command("draft", selection)).rejects.toThrow("changed");
    await expect(command("start", { ...plan, runId: crypto.randomUUID() })).rejects.toThrow("changed");
    expect(providers.inputs).toHaveLength(6);
  }, 30_000);

  it("runs three Opus and three Neon reviewers on the exact OpenCode routes or refuses the whole launch", async () => {
    const members = [
      reviewer("opencode", "anthropic/claude-opus-5-6", "Claude Opus 5.6", "Correctness", 3),
      reviewer("opencode", "google/gemini-4-neon", "Gemini 4 Neon", "Performance and security", 3),
    ];
    const base = turnControllerTestProviderInfo();
    const opencode: ProviderInfo = {
      ...base, id: "opencode", label: "OpenCode", version: "1.18.23",
      capabilityContract: { ...base.capabilityContract!, harnessId: "opencode-sdk", installedVersion: "1.18.23" },
      models: members.map(({ modelLabel, route }) => ({ ...base.models[0]!, id: route.modelId, label: modelLabel, fastMode: undefined })),
    };
    const { inspect, payload, providers, command, refreshProviderAccount } = await fixture([opencode]);
    const { teams } = reviewTeamStateSchema.parse(await command("save", { draft: { name: "Release", members } }));
    const { id, revision } = teams[0]!;
    const pin = (await inspect()).pin!;
    const start = () => command("start", payload({ id, revision }, pin));
    const earlyLaunch = vi.spyOn(providers, "run").mockRejectedValue(new Error("Unexpected provider launch"));
    opencode.version = null;
    await expect(start()).rejects.toThrow("cannot run tool-free team reviews");
    opencode.version = "2.6.7";
    await expect(start()).rejects.toThrow("cannot run tool-free team reviews");
    opencode.version = "1.18.23";
    opencode.capabilityContract!.installedVersion = "2.6.7";
    await expect(start()).rejects.toThrow("cannot run tool-free team reviews");
    opencode.capabilityContract!.installedVersion = opencode.version;
    const neon = opencode.models[1]!;
    opencode.models[1] = { ...neon, reasoningOptions: [] };
    await expect(start()).rejects.toThrow(/Gemini 4 Neon.+high effort/u);
    opencode.models[1] = neon;
    const prepare = vi.spyOn(providers, "harnessIdFor");
    refreshProviderAccount.mockImplementationOnce(async () => { opencode.models[1] = { ...neon, reasoningOptions: [] }; });
    await expect(start()).rejects.toThrow(/Gemini 4 Neon.+high effort/u);
    expect(prepare).not.toHaveBeenCalled();
    opencode.models[1] = neon;
    prepare.mockImplementationOnce((input) => {
      input.reasoningEffort = "low";
      return input.harnessId;
    });
    await expect(start()).rejects.toThrow("exact saved route");
    expect(earlyLaunch).not.toHaveBeenCalled();
    earlyLaunch.mockRestore();
    refreshProviderAccount.mockClear();
    const completion = start();
    await vi.waitFor(() => expect(providers.pending.size).toBe(6), { timeout: 10_000 });
    expect(refreshProviderAccount.mock.calls).toEqual([["opencode"]]);
    expect(providers.inputs.map(({ model }) => model).sort()).toEqual(members.flatMap(({ route, count }) => Array.from({ length: count }, () => route.modelId)));
    for (const [index, input] of providers.inputs.entries()) {
      expect(input).toMatchObject({
        modelSelection: { modelId: input.model, reasoningEffort: "high" },
        providerId: "opencode", toolPolicy: "none", reasoningEffort: "high",
      });
      providers.finish(index);
    }
    const { report } = reviewTeamStateSchema.parse(await completion);
    expect(report?.reviewers.filter((item) => item.status === "completed" && item.modelReported)).toHaveLength(6);
  }, 30_000);

  it("explains a changed route without forwarding arbitrary provider errors", async () => {
    const { inspect, payload, providers, command, saved } = await fixture();
    const completion = command("start", payload(await saved(), (await inspect()).pin!));
    await vi.waitFor(() => expect(providers.pending.size).toBe(2), { timeout: 10_000 });
    const message = "The reviewer reported a different model or effort. Its findings were discarded.";
    providers.finish(0, "", "failed", null, message);
    providers.finish(1, "", "failed", null, message + " Private diagnostics");
    const { report } = reviewTeamStateSchema.parse(await completion);
    expect(report?.reviewers).toContainEqual({ status: "failed", message });
    expect(report?.reviewers).toContainEqual({ status: "failed", message: "The isolated agent provider failed." });
  }, 20_000);

  it("saves an offline route but rechecks account, usage and the confirmed per-turn Claude limit at launch", async () => {
    const { saved, inspect, payload, command, providers, store, scope, claude, isolatedRuns } = await fixture();
    claude.canRun = false;
    claude.statusMessage = "Sign in to Claude.";
    const plan = payload(await saved(2), (await inspect()).pin!);
    await expect(command("start", plan)).rejects.toThrow(/Atlas.+Sign in/u);
    claude.canRun = true;
    claude.statusMessage = null;
    claude.rateLimits = [{ id: "weekly", label: "Weekly", usedPercent: 100, remainingPercent: 0, resetsAt: null, windowMinutes: 10_080 }];
    await expect(command("start", plan)).rejects.toThrow(/Atlas.+limit/u);
    claude.rateLimits = [];
    const setBudget = (claudeMaxBudgetUsd: number | null) => store.updateProject(scope.projectId, {
      preferences: { ...defaultProjectPreferences(), claudeMaxBudgetUsd },
    });
    setBudget(3);
    await expect(command("start", plan)).rejects.toThrow("spend limit changed");
    const confirmed = { ...plan, expectedClaudeBudgetUsd: 3 };
    const resolveHarness = vi.spyOn(providers, "harnessIdFor");
    resolveHarness.mockImplementationOnce((input) => { setBudget(null); return input.harnessId; });
    await expect(command("start", confirmed)).rejects.toThrow("spend limit changed");
    setBudget(3);
    resolveHarness.mockImplementationOnce((input) => { claude.authState = "unauthenticated"; return input.harnessId; });
    await expect(command("start", confirmed)).rejects.toThrow(/Atlas.+account/u);
    expect(isolatedRuns.activeReviewers()).toBe(0);
    expect(providers.inputs).toEqual([]);
    claude.authState = "authenticated";
    const review = command("start", confirmed);
    await vi.waitFor(() => expect(providers.pending.size).toBe(4), { timeout: 10_000 });
    for (const [index, input] of providers.inputs.entries()) {
      expect(input.maxBudgetUsd).toBe(input.providerId === "claude" ? 3 : undefined);
      providers.finish(index);
    }
    await review;
  }, 30_000);

  it("rejects a custom backend edited before launch or rerouted while checking admission", async () => {
    const { command, inspect, payload, providers, backendProfileController, refreshProviderAccount, read, claude } = await fixture();
    const member = releaseTeam.members[1]!;
    const profile = {
      ...backendProfileController.detail(member.route.backendProfileId),
      id: "custom:review", preset: "custom" as const, source: "custom" as const,
      authenticationMode: "api-key" as const, authState: "configured" as const,
      credentialGeneration: "generation-1", updatedAt: "2030-01-02T03:04:05.000Z",
    };
    vi.spyOn(backendProfileController, "detail").mockReturnValue(profile);
    vi.spyOn(backendProfileController, "validateSelection").mockImplementation((selection) => selection);
    vi.spyOn(backendProfileController, "readiness").mockResolvedValue({ ready: true, message: null });
    vi.spyOn(providers, "resolveModelRoute").mockImplementation((selection) => {
      const route = resolveNativeModelRoute(selection);
      return { ...route, backendProfile: {
        ...route.backendProfile, id: profile.id, source: profile.source, authenticationMode: profile.authenticationMode,
      } };
    });
    const custom = { ...member, route: { ...member.route, backendProfileId: profile.id } };
    const draft = { name: "Custom review", members: [custom] };
    await expect(command("save", { draft })).rejects.toThrow("changed");
    const state = reviewTeamStateSchema.parse(await command("save", {
      draft: { ...draft, members: [{ ...custom, backendUpdatedAt: profile.updatedAt }] },
    }));
    const { id, revision } = state.teams[0]!;
    const plan = payload({ id, revision }, (await inspect()).pin!);
    const harness = vi.spyOn(providers, "harnessIdFor");
    harness.mockImplementationOnce((input) => { profile.credentialGeneration = "generation-2"; return input.harnessId; });
    await expect(command("start", plan)).rejects.toThrow("backend changed before launch");
    harness.mockImplementationOnce((input) => {
      profile.routing = { mode: "simple", primaryModelId: "another-model" };
      return input.harnessId;
    });
    await expect(command("start", plan)).rejects.toThrow("backend changed before launch");
    profile.updatedAt = "2030-01-02T03:04:06.000Z";
    await expect(command("start", plan)).rejects.toThrow("changed");
    expect(refreshProviderAccount).not.toHaveBeenCalled();
    expect(providers.inputs).toEqual([]);
    expect(await read()).toMatchObject({ activeRunId: null, report: null });
    profile.updatedAt = "2030-01-02T03:04:05.000Z";
    profile.routing = { mode: "simple", primaryModelId: member.route.modelId };
    claude.canRun = false;
    const review = command("start", plan);
    await vi.waitFor(() => expect(providers.inputs).toHaveLength(1), { timeout: 10_000 });
    expect(providers.inputs[0]).toMatchObject({ backendProfile: { id: profile.id }, toolPolicy: "none" });
    expect(refreshProviderAccount).not.toHaveBeenCalled();
    providers.finish(0);
    await review;
  }, 25_000);

  it("cancels a native account refresh and rejects changes to the account or team during admission", async () => {
    const { command, saved, inspect, payload, providers, refreshProviderAccount, backendProfileController, codex, store, scope } = await fixture();
    const plan = payload(await saved(), (await inspect()).pin!);
    const readiness = vi.spyOn(backendProfileController, "readiness");
    let finishRefresh!: () => void;
    refreshProviderAccount.mockImplementationOnce(() => new Promise<void>((resolve) => { finishRefresh = resolve; }));
    const cancelled = command("start", plan);
    await vi.waitFor(() => expect(refreshProviderAccount).toHaveBeenCalledOnce());
    await command("cancel", { runId: plan.runId });
    await cancelled;
    expect(store.conversationWork.hasConversation(scope.conversationId)).toBe(false);
    finishRefresh();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(readiness).not.toHaveBeenCalled();
    codex.accountKind = "ChatGPT account";
    refreshProviderAccount.mockImplementationOnce(async () => { codex.accountKind = "OpenAI API key"; });
    await expect(command("start", plan)).rejects.toThrow("backend changed before launch");
    vi.spyOn(providers, "harnessIdFor").mockImplementationOnce((input) => {
      store.reviewTeams.save(scope.projectId, { name: "Changed", members: releaseTeam.members }, plan.team);
      return input.harnessId;
    });
    await expect(command("start", plan)).rejects.toThrow("team changed");
    expect(providers.inputs).toEqual([]);
  }, 25_000);

  it.each(["cancel", "disconnect", "shutdown"])("releases a pending readiness reservation on %s and ignores a late probe", async (cause) => {
    const { saved, inspect, payload, command, providers, store, scope, backendProfileController, socket, lifetime, isolatedRuns } = await fixture();
    const plan = payload(await saved(3), (await inspect()).pin!);
    let failProbe!: (error: Error) => void;
    const readiness = vi.spyOn(backendProfileController, "readiness")
      .mockImplementationOnce(() => new Promise<never>((_, reject) => { failProbe = reject; }));
    const review = command("start", plan);
    await vi.waitFor(() => expect(readiness).toHaveBeenCalledOnce());
    expect(store.conversationWork.hasProject(scope.projectId)).toBe(true);
    expect(store.hasActiveWorkspaceRunForConversation(scope.conversationId)).toBe(true);
    expect(store.conversationWork.reserve(scope.conversationId)).toBe(false);
    await expect(command("start", { ...plan, runId: crypto.randomUUID() })).rejects.toThrow("already running");
    if (cause === "cancel") await command("cancel", { runId: plan.runId });
    else if (cause === "disconnect") socket.emit("close");
    else lifetime.abort();
    await vi.waitFor(() => expect(store.conversationWork.hasProject(scope.projectId)).toBe(false));
    await review;
    expect(socket.listenerCount("close")).toBe(0);
    failProbe(new Error("Late probe failure"));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(readiness).toHaveBeenCalledOnce();
    expect(providers.inputs).toEqual([]);
    expect(isolatedRuns.activeReviewers()).toBe(0);
    expect(store.reviewTeams.read(scope, null)).toMatchObject({ report: null, history: [] });
  }, 20_000);

  it("includes unconfirmed cleanup in the six slots reserved across chats still checking readiness", async () => {
    const { saved, inspect, payload, command, providers, store, scope, directory, backendProfileController, isolatedRuns } = await fixture();
    const plan = payload(await saved(), (await inspect()).pin!);
    const first = command("start", plan);
    await vi.waitFor(() => expect(providers.pending.size).toBe(2), { timeout: 10_000 });
    vi.spyOn(providers, "stopOwned").mockResolvedValueOnce("identity-mismatch");
    await command("cancel", { runId: plan.runId });
    await first;
    expect(isolatedRuns.activeReviewers()).toBe(1);
    await expect(command("start", { ...plan, runId: crypto.randomUUID() })).rejects.toThrow("restart Inertia");
    const another = store.createConversation(scope.projectId, "Pending review");
    const team = store.reviewTeams.save(scope.projectId, {
      name: "Four reviews", members: releaseTeam.members.map((member) => ({ ...member, count: 2 })),
    });
    const second = { ...payload({ id: team.id, revision: team.revision }, plan.expected), conversationId: another.id };
    let finishProbe!: (result: null) => void;
    const readiness = vi.spyOn(backendProfileController, "readiness")
      .mockImplementationOnce(() => new Promise<null>((resolve) => { finishProbe = resolve; }));
    const pending = command("start", second);
    await vi.waitFor(() => expect(readiness).toHaveBeenCalledOnce());
    const checkout = join(directory, "third");
    await mkdir(checkout);
    const project = store.createProject("Other", checkout);
    const chat = store.createConversation(project.id, "Third review");
    const last = store.reviewTeams.save(project.id, { name: releaseTeam.name, members: releaseTeam.members });
    await expect(command("start", {
      ...payload({ id: last.id, revision: last.revision }, plan.expected), projectId: project.id, conversationId: chat.id,
    })).rejects.toThrow(/At most six.*restart Inertia/u);
    expect(readiness).toHaveBeenCalledOnce();
    await command("cancel", { conversationId: another.id, runId: second.runId });
    await pending;
    finishProbe(null);
    expect(isolatedRuns.activeReviewers()).toBe(1);
  }, 25_000);

  it("rechecks isolated activity after draft inspection and cancels outstanding Git reads when their socket closes", async () => {
    const { inspect, command, store, scope, socket, isolatedRuns, secureFileAuthorities, authorityRef } = await fixture();
    const report = { ...releaseReport(), ...scope, pin: (await inspect()).pin! };
    store.reviewTeams.begin(report);
    const selection = { authorityRef, runId: report.id, findings: [0] };
    vi.spyOn(isolatedRuns, "has").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await expect(command("draft", selection)).rejects.toThrow("new review");
    const resolve = vi.spyOn(secureFileAuthorities, "resolve");
    for (const type of ["inspect", "draft"]) {
      resolve.mockImplementationOnce((_owner, _ref, _purpose, _binding, options) => new Promise<never>((_, reject) => {
        options!.signal!.addEventListener("abort", () => reject(new Error("Cancelled")), { once: true });
      }));
      const request = type === "inspect" ? inspect() : command("draft", selection);
      const rejected = expect(request).rejects.toThrow();
      await vi.waitFor(() => expect(resolve).toHaveBeenCalledOnce(), { timeout: 5_000 });
      socket.emit("close");
      await rejected;
      expect(resolve.mock.calls[0]![4]!.signal!.aborted).toBe(true);
      expect(socket.listenerCount("close")).toBe(0);
      resolve.mockClear();
    }
  }, 25_000);

  it("keeps every failure message printable, nonempty and within the persisted report limit", () => {
    for (const raw of ["", "\r\n\0\u0085\u2028\u2029\u200b\ud800", "A\nB", "x".repeat(499) + "🔎".repeat(100)]) {
      const report = releaseReport();
      const message = reviewFailureMessage(raw);
      report.reviewers[0] = { status: "failed", message };
      expect(reviewTeamReportSchema.safeParse(report).success).toBe(true);
      expect(message).toBe(message.trim());
      if (raw.startsWith("x")) expect(message).toBe("x".repeat(499));
    }
  });

  it("refuses stale routes, missing effort, unavailable credentials or a blocked last admission before any provider starts", async () => {
    const { saved, inspect, payload, backendProfileController, claude, command, providers, read, isolatedRuns } = await fixture();
    const plan = payload(await saved(), (await inspect()).pin!);
    const model = claude.models[0]!;
    claude.models = [];
    await expect(command("start", plan)).rejects.toThrow(/Atlas.+no longer offered/u);
    claude.models = [{ ...model, reasoningOptions: [] }];
    await expect(command("start", plan)).rejects.toThrow(/Atlas.+high effort/u);
    claude.models = [model];
    const readiness = vi.spyOn(backendProfileController, "readiness");
    readiness.mockResolvedValueOnce(null).mockResolvedValueOnce({ ready: false, message: "Renew the credential." });
    await expect(command("start", plan)).rejects.toThrow(/Security.+Atlas.+Renew the credential/u);
    providers.admissionProblem.mockImplementation((input) => input.model === "atlas" ? "Read-only mode is unavailable." : null);
    await expect(command("start", plan)).rejects.toThrow(/Security.+Atlas.+Read-only mode/u);
    expect(providers.inputs).toHaveLength(0);
    expect(isolatedRuns.activeReviewers()).toBe(0);
    expect(await read()).toMatchObject({ activeRunId: null, report: null, history: [] });
  }, 25_000);

  it("aborts the whole admission if a reviewer is stopped while the team is preparing", async () => {
    const { saved, inspect, command, payload, providers, scope, read, isolatedRuns } = await fixture();
    const plan = payload(await saved(2), (await inspect()).pin!);
    vi.spyOn(providers, "harnessIdFor").mockImplementationOnce((input) => {
      isolatedRuns.stopConversation(scope.conversationId, "team-review");
      return input.harnessId;
    });
    await expect(command("start", plan)).rejects.toThrow("stopped");
    expect(providers.inputs).toEqual([]);
    expect(isolatedRuns.activeReviewers()).toBe(0);
    expect(await read()).toMatchObject({ activeRunId: null, report: null, history: [] });
  }, 20_000);

  it("checks repo ownership and chat activity, restricts cancellation to the owner, and keeps finished work", async () => {
    const { saved, inspect, command, payload, providers, isActive, read, isolatedRuns } = await fixture();
    const plan = payload(await saved(), (await inspect()).pin!);
    await expect(command("start", { ...plan, projectId: crypto.randomUUID() })).rejects.toThrow("outside");
    isActive.mockReturnValueOnce(true);
    await expect(command("start", plan)).rejects.toThrow("current agent");
    await expect(command("start", { ...plan, authorityRef: crypto.randomUUID() })).rejects.toThrow();
    expect(providers.inputs).toHaveLength(0);
    const review = command("start", plan);
    await vi.waitFor(() => expect(providers.pending.size).toBe(2), { timeout: 10_000 });
    providers.finish(0);
    await vi.waitFor(async () => expect((await read()).report?.reviewers.some((item) => item.status === "completed")).toBe(true));
    await expect(command("cancel", { runId: plan.runId }, fakeSocket())).rejects.toThrow("does not own");
    expect(providers.pending.size).toBe(1);
    await command("cancel", { runId: plan.runId });
    const result = reviewTeamStateSchema.parse(await review);
    expect(result.report?.reviewers.map((item) => item.status).sort()).toEqual(["cancelled", "completed"]);
    expect(result.activeRunId).toBeNull();
    expect(providers.pending.size).toBe(0);
    expect(isolatedRuns.activeReviewers()).toBe(0);
  }, 25_000);

  it("pins identical working, commit and branch patches under user diff settings", async () => {
    const { workspace, git, inspect, file } = await fixture();
    git("config", "diff.mnemonicPrefix", "true");
    git("config", "diff.suppressBlankEmpty", "true");
    git("config", "diff.context", "0");
    git("config", "color.ui", "always");
    await writeFile(file, "header\n\nexport const parse = () => null;\n");
    git("commit", "-qam", "Add blank line");
    git("branch", "before");
    await writeFile(file, "header\n\nexport const parse = () => 1;\n");
    await writeFile(join(workspace, "café.ts"), "export const cafe = 1;\n");
    git("add", "café.ts");
    const current = await inspect();
    expect(current.paths).toEqual(["café.ts", "parser.ts"]);
    expect(current.pin).not.toBeNull();
    git("commit", "-qam", "Change text");
    const commit = await inspect({ kind: "commit" });
    const branch = await inspect({ kind: "branch", base: "refs/heads/before" });
    expect(commit.pin?.fingerprint).toBe(current.pin?.fingerprint);
    expect(branch.pin?.fingerprint).toBe(current.pin?.fingerprint);
  }, 30_000);

  it("rejects omitted staged changes even when another file has a visible diff", async () => {
    const { file, workspace, git, inspect, providers } = await fixture();
    await writeFile(join(workspace, "extra.txt"), "Notes\n");
    git("add", "parser.ts");
    await writeFile(file, "export const parse = () => null;\n");
    expect((await inspect()).reason).toContain("staged");
    expect(providers.inputs).toEqual([]);
  }, 30_000);

  it("refuses sensitive files and credential patterns before contacting a reviewer", async () => {
    const { workspace, inspect, providers } = await fixture();
    const extra = join(workspace, "extra.txt");
    const secret = join(workspace, ".env.local");
    await writeFile(secret, "FEATURE_FLAG=true\n");
    expect(await inspect()).toMatchObject({ pin: null, reason: expect.stringContaining("credentials") });
    await rm(secret);
    await writeFile(extra, "-----BEGIN PRIVATE KEY-----\nfixture\n");
    expect((await inspect()).reason).toContain("credentials");
    await writeFile(extra, "https://account:fixture@example.test/\n");
    expect((await inspect()).reason).toContain("credentials");
    expect(providers.inputs).toEqual([]);
  }, 30_000);

  it("keeps local and commit reviews available when the branch picker overflows", async () => {
    const { git, workspace, inspect } = await fixture();
    const sha = git("rev-parse", "HEAD");
    execFileSync("git", ["update-ref", "--stdin"], {
      cwd: workspace, windowsHide: true,
      input: Array.from({ length: 1_001 }, (_, index) => `create refs/heads/test-${index} ${sha}\n`).join(""),
    });
    expect(await inspect()).toMatchObject({ branches: [], pin: { files: 1 } });
    expect(await inspect({ kind: "commit" })).toMatchObject({ branches: [], pin: { files: 1 } });
  }, 60_000);

  it("pins the latest commit or branch merge base and refuses a moved HEAD", async () => {
    const { saved, inspect, command, payload, providers, git } = await fixture();
    const firstHead = git("rev-parse", "HEAD");
    git("commit", "-qam", "Parser update");
    const commit = await inspect({ kind: "commit" });
    expect(commit.branches).toContain("refs/heads/base");
    const branch = await inspect({ kind: "branch", base: "refs/heads/base" });
    expect(commit.pin).toMatchObject({ base: firstHead, files: 1, head: git("rev-parse", "HEAD") });
    expect(branch.pin).toMatchObject({ base: firstHead, files: 1, head: commit.pin!.head });
    const plan = payload(await saved(), commit.pin!);
    git("commit", "--quiet", "--allow-empty", "-m", "Next commit");
    await expect(command("start", plan)).rejects.toThrow("changed");
    expect(providers.inputs).toHaveLength(0);
  }, 30_000);

  it("refuses empty, binary and oversized working diffs", async () => {
    const { file, inspect, providers, git } = await fixture();
    git("restore", "--", "parser.ts");
    expect((await inspect()).pin).toBeNull();
    await writeFile(file, Buffer.from([0x00, 0x01, 0xff]));
    expect((await inspect()).reason).toContain("binary");
    await writeFile(file, "x".repeat(MAX_TEAM_REVIEW_BYTES + 10));
    expect((await inspect()).reason).toContain("128 KiB");
    expect(providers.inputs).toHaveLength(0);
  }, 30_000);
});
