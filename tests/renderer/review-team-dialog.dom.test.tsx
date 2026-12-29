import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import ReviewTeamDialog from "../../src/renderer/src/components/review-team/ReviewTeamDialog";
import type { ReviewTeamDialogProps } from "../../src/renderer/src/components/review-team/useReviewTeam";
import type { CommandRunner, CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import { registerComposerPrefillTarget } from "../../src/renderer/src/utils/composerPrefill";
import { backendEndpointIdentity } from "../../src/shared/backend-endpoint-identity";
import { BACKEND_PRESETS, normalizeBackendBaseUrl } from "../../src/shared/backend-presets";
import {
  providerNativeBackendProfile, providerNativeHarnessId, providerNativeModelSelection, resolveHarnessBackendCompatibility,
  type ModelBackendProfileView, type ProviderInfo,
} from "../../src/shared/contracts";
import {
  type ReviewTeamInspection, type ReviewTeamReport, type ReviewTeamResult, type ReviewTeamState,
} from "../../src/shared/review-teams";
import { releaseReport, releaseTeam, reviewFinding, reviewPin, reviewScope } from "../support/review-team-fixture";
import { backendView } from "./backend-view-fixtures";

const authorityRef = "c8ba558f-db2a-4963-a9df-3cfbb2cfb1b2";
const now = "2030-01-02T03:04:05.000Z";
const metadata = { freshness: "fresh", provenance: "provider", updatedAt: now, lastAttemptedAt: now, refreshing: false } as const;

function agent(id: "codex" | "claude") {
  const name = id === "codex" ? "Codex" : "Claude";
  const backend = providerNativeBackendProfile(id);
  const harnessId = providerNativeHarnessId(id);
  const models = (id === "codex" ? [["gpt-test", "GPT Test"], ["gpt-next", "GPT Next"]] : [["atlas", "Atlas"]])
    .map(([model, label], index) => ({
      id: model!, label: label!, description: "", isDefault: index === 0, inputModalities: ["text" as const],
      reasoningOptions: [{ value: "high", label: "High", description: "" }], defaultReasoningEffort: "high",
    }));
  const provider: ProviderInfo = {
    id, label: name, command: id, available: true, version: "1", executable: id, installState: "installed",
    authState: "authenticated", canRun: true, statusMessage: null, models,
    rateLimits: [], metadataState: { models: metadata, rateLimits: metadata },
  };
  const profile = backendView<ModelBackendProfileView>({
    ...backend, displayName: name, harnessId, preset: "native", allowInsecureLocalhost: false, credentialGeneration: null,
    models: models.map((model) => ({
      id: model.id, displayName: model.label, contextWindowTokens: null, capabilities: [], reasoningOptions: model.reasoningOptions,
    })),
    routing: { mode: "simple", primaryModelId: "provider-default" }, capabilityHints: [], createdAt: now, updatedAt: now,
    endpointHost: null, authState: "harness-managed", connectionState: "connected",
    compatibility: resolveHarnessBackendCompatibility(harnessId, backend), latestProbe: null, canDelete: false, canDisable: false,
  });
  return { provider, profile };
}

function fixture(report: ReviewTeamReport | null = null) {
  const codex = agent("codex");
  const claude = agent("claude");
  const state: ReviewTeamState = {
    kind: "review.team.state", teams: [releaseTeam], report, activeRunId: null,
    history: report ? [{ id: report.id, teamName: report.team.name, startedAt: report.startedAt, head: report.pin.head }] : [],
  };
  const inspection: ReviewTeamInspection = {
    kind: "review.team.inspection", branches: ["refs/heads/main"], head: reviewPin.head, pin: reviewPin, reason: null, paths: ["parser.ts"],
  };
  let complete: ((result: ReviewTeamState) => void) | undefined;
  const dispatch = async (command: CommandWithoutId): Promise<ReviewTeamResult> => {
    switch (command.type) {
      case "review.team.read": return { ...state };
      case "review.team.inspect": return { ...inspection, pin: inspection.pin ? { ...inspection.pin, source: command.payload.source } : null };
      case "review.team.save": {
        state.teams = [{ ...releaseTeam, ...command.payload.draft }];
        return { ...state };
      }
      case "review.team.start":
        state.activeRunId = command.payload.runId;
        return new Promise((resolve) => { complete = resolve; });
      case "review.team.cancel":
        state.activeRunId = null;
        complete?.({ ...state });
        return { ...state };
      case "review.team.draft":
        return { kind: "review.team.draft", conversationId: reviewScope.conversationId, runId: command.payload.runId, text: "Verify selected fixes" };
      default: throw new Error(`Unexpected ${command.type}`);
    }
  };
  const run = vi.fn<CommandRunner>(async (_key, command) => ({
    type: "request.result", requestId: crypto.randomUUID(), result: await dispatch(command),
  }));
  const props: ReviewTeamDialogProps = {
    ...reviewScope, authorityRef, run, clean: false,
    providers: [codex.provider, claude.provider], profiles: [codex.profile, claude.profile],
    selection: providerNativeModelSelection({ providerId: "codex", modelId: "gpt-test", reasoningEffort: "high" }),
    onSetup: vi.fn(), onClose: vi.fn(), onDrafted: vi.fn(),
  };
  const finish = () => {
    if (!state.activeRunId || !complete) throw new Error("No review in progress");
    state.report = { ...releaseReport(), id: state.activeRunId };
    state.activeRunId = null;
    complete({ ...state });
  };
  return { props, state, run, codex, claude, inspection, finish, calls: () => run.mock.calls.map(([, command]) => command) };
}

function gateway(profile: ModelBackendProfileView): ModelBackendProfileView {
  return {
    ...profile, id: "custom:gateway", displayName: "Research gateway", source: "custom",
    preset: "custom", endpointIdentity: "endpoint:other", authState: "configured", routeKind: "api-key",
  };
}

const button = (name: string) => screen.getByRole("button", { name });
const select = (name: string, value: string) => fireEvent.change(screen.getByRole("combobox", { name }), { target: { value } });
const draftLabel = "Draft fixes for this chat";

function holdNext(run: ReturnType<typeof fixture>["run"]) {
  let release!: (result: ReviewTeamResult) => void;
  const pending = new Promise<ReviewTeamResult>((resolve) => { release = resolve; });
  run.mockImplementationOnce(async () => ({
    type: "request.result", requestId: crypto.randomUUID(), result: await pending,
  }));
  return (result: ReviewTeamResult) => act(async () => { release(result); });
}

function escapeFromDialog() {
  const target = document.activeElement!;
  expect(screen.getByRole("dialog").contains(target)).toBe(true);
  fireEvent.keyDown(target, { key: "Escape" });
}

async function verifiedFinding() {
  const check = await screen.findByRole("checkbox", { name: reviewFinding.title });
  await waitFor(() => expect(check).toBeEnabled());
  return check;
}

describe("review team dialog", () => {
  it("uses a single portalled dialog and preserves the exact saved 3 + 3 routes, count limits and branch choice", async () => {
    const { state, props, calls } = fixture();
    state.teams = [];
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const view = render(<ReviewTeamDialog {...props} claudeMaxBudgetUsd={5} />);
    expect(view.container.querySelector("[role=dialog]")).toBeNull();
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Review with team");
    const newTeam = await screen.findByRole("button", { name: "New team" });
    expect(newTeam).toHaveFocus();
    fireEvent.click(newTeam);
    const name = screen.getByRole("textbox", { name: "Team name" });
    expect(name).toHaveFocus();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    fireEvent.change(name, { target: { value: "Cross-check" } });
    select("Count 1", "3");
    select("Model 1", "gpt-next");
    select("Effort 1", "high");
    fireEvent.click(button("Add group"));
    select("Provider 2", props.profiles[1]!.id);
    select("Effort 2", "high");
    select("Count 2", "4");
    expect(button("Save team")).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("six reviewers");
    select("Count 2", "3");
    expect(button("Add group")).toBeDisabled();
    fireEvent.click(button("Save team"));
    const start = await screen.findByRole("button", { name: "Start 6 reviews" });
    await waitFor(() => expect(start).toBeEnabled());
    expect(screen.getByText("3 × Codex · GPT Next · High effort")).toBeVisible();
    expect(screen.getByText("3 × Claude · Atlas · High effort")).toBeVisible();
    expect(screen.getByText(/Up to \$5 per Claude reviewer, \$15 total for 3 covered reviewers. Other reviewers have no spend limit/u)).toBeVisible();
    expect(calls().find(({ type }) => type === "review.team.save")).toMatchObject({
      payload: { ...reviewScope, draft: { name: "Cross-check", members: [
        { role: "Correctness", count: 3, route: { modelId: "gpt-next", reasoningEffort: "high", harnessId: "codex-app-server" } },
        { role: "Edge cases", count: 3, route: { modelId: "atlas", reasoningEffort: "high", harnessId: "claude-agent-sdk" } },
      ] } },
    });
    select("What to review", "refs/heads/main");
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(start);
    expect(calls().find(({ type }) => type === "review.team.start")).toMatchObject({
      payload: { ...reviewScope, authorityRef, expectedClaudeBudgetUsd: 5, expected: { ...reviewPin, source: { kind: "branch", base: "refs/heads/main" } } },
    });
    expect(calls().filter(({ type }) => type === "review.team.start")).toHaveLength(1);
    const stop = button("Stop reviews");
    stop.focus();
    fireEvent.click(stop);
    expect(stop).toHaveFocus();
    expect(stop).toHaveAttribute("aria-disabled", "true");
    await waitFor(() => expect(button("Start 6 reviews")).toBeEnabled());
    expect(calls().find(({ type }) => type === "review.team.cancel")).toBeDefined();
    escapeFromDialog();
    expect(props.onClose).toHaveBeenCalledOnce();
    view.unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it("follows late discovery for untouched suggestions and keeps role, count and explicit routes", async () => {
    const { props, state, codex, claude } = fixture();
    state.teams = [];
    const acp: ModelBackendProfileView = {
      ...codex.profile, id: "acp", providerId: "grok", harnessId: "grok-acp", displayName: "Approval-only agent",
    };
    const pi: ModelBackendProfileView = { ...codex.profile, id: "pi", providerId: "pi", harnessId: "pi-rpc" };
    const openCode: ModelBackendProfileView = { ...codex.profile, id: "opencode", providerId: "opencode", harnessId: "opencode-sdk" };
    const view = render(<ReviewTeamDialog {...props} profiles={[acp, pi, openCode]}
      providers={[{ ...codex.provider, id: "opencode", version: null }]} />);
    fireEvent.click(await screen.findByRole("button", { name: "New team" }));
    fireEvent.change(screen.getByLabelText("Team name"), { target: { value: "Nightly" } });
    expect(screen.getByText(/Set up Codex, Claude or OpenCode 1\.x/u)).toBeVisible();
    view.rerender(<ReviewTeamDialog {...props} profiles={[openCode]}
      providers={[{ ...codex.provider, id: "opencode", version: "2.6.7" }]} />);
    expect(screen.queryByLabelText("Model 1")).toBeNull();
    expect(button("Add group")).toBeDisabled();
    expect(button("Save team")).toBeDisabled();
    view.rerender(<ReviewTeamDialog {...props} profiles={[acp, claude.profile]} />);
    expect(screen.getByLabelText("Model 1")).toHaveValue("atlas");
    expect(screen.queryByRole("option", { name: acp.displayName })).toBeNull();
    fireEvent.change(screen.getByLabelText("Role 1"), { target: { value: "Data integrity" } });
    select("Count 1", "3");
    fireEvent.click(button("Add group"));
    select("Effort 2", "high");
    view.rerender(<ReviewTeamDialog {...props} />);
    expect(screen.getByLabelText("Team name")).toHaveValue("Nightly");
    expect(screen.getByLabelText("Role 1")).toHaveValue("Data integrity");
    expect(screen.getByLabelText("Count 1")).toHaveValue("3");
    expect(screen.getByLabelText("Provider 1")).toHaveValue(codex.profile.id);
    expect(screen.getByLabelText("Model 1")).toHaveValue("gpt-test");
    expect(screen.getByLabelText("Provider 2")).toHaveValue(claude.profile.id);
    expect(screen.getByLabelText("Model 2")).toHaveValue("atlas");
    select("Model 1", "gpt-next");
    view.rerender(<ReviewTeamDialog {...props} profiles={[claude.profile]} />);
    expect(screen.getByLabelText("Model 1")).toHaveValue("");
    expect(button("Save team")).toBeDisabled();
    view.rerender(<ReviewTeamDialog {...props} />);
    expect(screen.getByLabelText("Model 1")).toHaveValue("gpt-next");
    expect(button("Save team")).toBeEnabled();
  });

  it("keeps an existing team editable at a temporary usage limit and refuses to launch it", async () => {
    const { props, codex, claude, calls } = fixture();
    codex.provider.rateLimits = [{ id: "session", label: "session", remainingPercent: 0, usedPercent: 100, resetsAt: null, windowMinutes: 60 }];
    claude.provider.canRun = false;
    claude.provider.statusMessage = "Provider temporarily offline";
    render(<ReviewTeamDialog {...props} />);
    await screen.findByText(/session usage limit/u);
    expect(screen.getByText(/temporarily offline/u)).toBeVisible();
    expect(button("Start 2 reviews")).toBeDisabled();
    fireEvent.click(button("Edit"));
    fireEvent.change(screen.getByLabelText("Team name"), { target: { value: "Release check" } });
    const save = button("Save team");
    expect(save).toBeEnabled();
    save.focus();
    fireEvent.click(save);
    expect(save).toHaveFocus();
    expect(save).toHaveAttribute("aria-disabled", "true");
    const team = await screen.findByRole("combobox", { name: "Team" });
    expect(team).toHaveFocus();
    expect(calls().find(({ type }) => type === "review.team.save")).toMatchObject({
      payload: { draft: { name: "Release check", members: releaseTeam.members } },
    });
    expect(button("Start 2 reviews")).toBeDisabled();
    escapeFromDialog();
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("keeps focus inside the editor at the group limit, after removal and across deletion confirmation", async () => {
    const { props } = fixture();
    render(<ReviewTeamDialog {...props} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    select("Count 1", "4");
    const add = button("Add group");
    add.focus();
    fireEvent.click(add);
    expect(add).toBeDisabled();
    expect(screen.getByLabelText("Role 3")).toHaveFocus();
    const remove = button("Remove group 3");
    remove.focus();
    fireEvent.click(remove);
    expect(screen.getByLabelText("Role 2")).toHaveFocus();
    button("Delete…").focus();
    fireEvent.click(button("Delete…"));
    expect(button("Keep")).toHaveFocus();
    fireEvent.click(button("Keep"));
    expect(button("Delete…")).toHaveFocus();
    escapeFromDialog();
    expect(screen.getByRole("combobox", { name: "Team" })).toHaveFocus();
    escapeFromDialog();
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("labels unavailable effort and exhausted usage without substituting a model", async () => {
    const { props, claude, codex, calls } = fixture();
    claude.profile.models = [{ ...claude.profile.models[0]!, reasoningOptions: [] }];
    codex.provider.rateLimits = [{ id: "session", label: "session", remainingPercent: 0, usedPercent: 100, resetsAt: null, windowMinutes: 60 }];
    render(<ReviewTeamDialog {...props} />);
    const reviewers = await screen.findByRole("region", { name: "Reviewers" });
    expect(within(reviewers).getByText(/Atlas does not offer high effort/u)).toBeVisible();
    expect(within(reviewers).getByText(/session usage limit/u)).toBeVisible();
    expect(button("Start 2 reviews")).toBeDisabled();
    fireEvent.click(button("Edit"));
    expect(screen.getByRole("combobox", { name: "Effort 2" })).toHaveValue("high");
    expect(button("Save team")).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Review with team");
    fireEvent.click(button("Agent settings"));
    expect(props.onSetup).toHaveBeenCalledOnce();
    expect(calls().some(({ type }) => type === "review.team.start")).toBe(false);
  });

  it("deduplicates reports, defaults to no selections and only inserts checked findings into the owning chat", async () => {
    const report = releaseReport();
    const first = report.reviewers[0]!;
    if (first.status === "completed") first.modelReported = true;
    const { props, calls } = fixture(report);
    const receive = vi.fn();
    const receiveReviewDraft = vi.fn(() => "inserted" as const);
    const unregister = registerComposerPrefillTarget({ conversationId: () => report.conversationId, receive, receiveReviewDraft });
    try {
      render(<ReviewTeamDialog {...props} />);
      const draft = await screen.findByRole("button", { name: "Draft fixes for this chat" });
      expect(draft).toBeDisabled();
      expect(screen.getAllByRole("checkbox")).toHaveLength(1);
      expect(screen.getByText("Found by 2")).toBeVisible();
      const check = await verifiedFinding();
      expect(check).not.toBeChecked();
      expect(check).toHaveAccessibleDescription(/high.*parser.ts:1.*Found by 2.*No tokens.*Correctness · Codex.*Security · Requested Claude/iu);
      expect(screen.getByText(/#1 · Correctness · Codex · GPT Test · High effort \/ #2 · Security · Requested Claude · Atlas · High effort/u)).toBeVisible();
      fireEvent.click(screen.getByText("Original reports (2)"));
      expect(screen.getByText(/#1 Correctness · Codex · GPT Test · High effort/u)).toBeVisible();
      expect(screen.getByText(/#2 Security · Requested Claude · Atlas · High effort/u)).toBeVisible();
      fireEvent.click(check);
      expect(draft).toBeEnabled();
      fireEvent.click(draft);
      await waitFor(() => expect(props.onDrafted).toHaveBeenCalledOnce());
      expect(calls().at(-1)).toEqual({ type: "review.team.draft", payload: {
        ...reviewScope, authorityRef, runId: report.id, findings: [0],
      } });
      expect(receiveReviewDraft).toHaveBeenCalledExactlyOnceWith({ conversationId: reviewScope.conversationId, text: "Verify selected fixes" });
      expect(receive).not.toHaveBeenCalled();
      expect(props.onClose).toHaveBeenCalledOnce();
    } finally {
      unregister();
    }
  });

  it("keeps the selection if the handoff would exceed the existing draft limit", async () => {
    const report = releaseReport();
    const { props } = fixture(report);
    const unregister = registerComposerPrefillTarget({
      conversationId: () => report.conversationId, receive: vi.fn(), receiveReviewDraft: () => "too-long",
    });
    try {
      render(<ReviewTeamDialog {...props} />);
      const draft = await screen.findByRole("button", { name: "Draft fixes for this chat" });
      fireEvent.click(await verifiedFinding());
      draft.focus();
      fireEvent.click(draft);
      expect(draft).toHaveFocus();
      expect(await screen.findByRole("alert")).toHaveTextContent("combined draft is too long");
      expect(draft).toHaveFocus();
      expect(screen.getByRole("checkbox")).toBeChecked();
      expect(props.onClose).not.toHaveBeenCalled();
      expect(props.onDrafted).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });

  it("invalidates earlier findings on a changed commit even when the working tree is now clean", async () => {
    const { props, inspection, calls } = fixture(releaseReport());
    render(<ReviewTeamDialog {...props} />);
    const check = await verifiedFinding();
    fireEvent.click(check);
    check.focus();
    inspection.head = "d".repeat(40);
    inspection.pin = null;
    inspection.reason = "No changes in this comparison.";
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(await screen.findByText(/Reviewed bbbbbbbb · now dddddddd/u)).toBeVisible();
    expect(screen.getByRole("checkbox")).toBeDisabled();
    expect(button(draftLabel)).toBeDisabled();
    await waitFor(() => expect(button("Close review teams")).toHaveFocus());
    expect(calls().some(({ type }) => type === "review.team.draft")).toBe(false);
    fireEvent.click(button("Review again"));
    expect(screen.getByRole("combobox", { name: "Team" })).toHaveFocus();
    select("What to review", "commit");
    expect(calls().at(-1)).toMatchObject({ type: "review.team.inspect", payload: { source: { kind: "commit" } } });
    await screen.findByText("No changes in this comparison.");
  });

  it("keeps the previous inspection and draft action during focus and authority revalidation of the same repository", async () => {
    const repositoryPath = "packages/parser";
    const { props, run, calls, inspection } = fixture({ ...releaseReport(), repositoryPath });
    const view = render(<ReviewTeamDialog {...props} repositoryPath={repositoryPath} />);
    fireEvent.click(await verifiedFinding());
    const draft = button(draftLabel);
    draft.focus();
    const focusCheck = holdNext(run);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(calls().at(-1)).toMatchObject({ type: "review.team.inspect", payload: { authorityRef, repositoryPath } });
    expect(button(draftLabel)).toBe(draft);
    expect(draft).toBeEnabled();
    expect(draft).toHaveFocus();
    const authorityCheck = holdNext(run);
    const freshAuthority = crypto.randomUUID();
    view.rerender(<ReviewTeamDialog {...props} repositoryPath={repositoryPath} authorityRef={freshAuthority} />);
    expect(calls().at(-1)).toMatchObject({ type: "review.team.inspect", payload: { authorityRef: freshAuthority, repositoryPath } });
    expect(button(draftLabel)).toBe(draft);
    expect(draft).toBeEnabled();
    await authorityCheck(inspection);
    await focusCheck({ ...inspection, pin: null, reason: "Outdated inspection" });
    expect(screen.queryByText("Outdated inspection")).toBeNull();
    expect(draft).toBeEnabled();
    expect(draft).toHaveFocus();
    escapeFromDialog();
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("never converts a rejected draft into a paid rerun and requires confirmation in the plan", async () => {
    const { props, inspection, run, calls } = fixture(releaseReport());
    render(<ReviewTeamDialog {...props} />);
    fireEvent.click(await verifiedFinding());
    const draft = button(draftLabel);
    draft.focus();
    inspection.pin = { ...reviewPin, fingerprint: "a".repeat(64) };
    run.mockRejectedValueOnce(new Error("Cannot draft because the reviewed diff changed."));
    fireEvent.click(draft);
    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot draft");
    expect(await screen.findByText(/The diff changed. Review again/u)).toBeVisible();
    expect(button(draftLabel)).toBe(draft);
    expect(draft).toBeDisabled();
    fireEvent.click(draft);
    expect(calls().filter(({ type }) => type === "review.team.draft")).toHaveLength(1);
    expect(calls().some(({ type }) => type === "review.team.start")).toBe(false);
    fireEvent.click(button("Review again"));
    expect(button("Start 2 reviews")).toBeEnabled();
    expect(screen.getByText(/No spend limit set/u)).toBeVisible();
    expect(calls().some(({ type }) => type === "review.team.start")).toBe(false);
  });

  it("preserves focus while refreshing and ignores repeated clicks until the operation finishes", async () => {
    const { props, state, run, calls } = fixture();
    render(<ReviewTeamDialog {...props} />);
    await screen.findByText(/No spend limit set/u);
    const release = holdNext(run);
    const refresh = button("Refresh teams and diff");
    refresh.focus();
    fireEvent.click(refresh);
    expect(refresh).toHaveFocus();
    expect(refresh).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(refresh);
    expect(calls().filter(({ type }) => type === "review.team.read")).toHaveLength(2);
    await release({ ...state });
    expect(refresh).not.toHaveAttribute("aria-disabled", "true");
    expect(refresh).toHaveFocus();
    escapeFromDialog();
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("keeps Start stable during a recheck and moves focus from the running footer to the completed report", async () => {
    const { props, calls, run, inspection, finish } = fixture();
    render(<ReviewTeamDialog {...props} />);
    await screen.findByText(/No spend limit set/u);
    const start = button("Start 2 reviews");
    start.focus();
    const recheck = holdNext(run);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(button("Start 2 reviews")).toBe(start);
    expect(start).toHaveFocus();
    expect(start).toBeEnabled();
    fireEvent.click(start);
    expect(calls().at(-1)).toMatchObject({ type: "review.team.start", payload: { expected: reviewPin, expectedClaudeBudgetUsd: null } });
    await recheck(inspection);
    button("Hide").focus();
    await act(async () => { finish(); });
    expect(button("Review again")).toHaveFocus();
    escapeFromDialog();
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("clears a temporary polling error on recovery and verifies the diff only after completion", async () => {
    const report = releaseReport();
    const { props, run, state, calls } = fixture({ ...report, reviewers: [{ status: "running" }, { status: "running" }] });
    state.activeRunId = report.id;
    render(<ReviewTeamDialog {...props} />);
    await screen.findByRole("button", { name: "Stop reviews" });
    run.mockRejectedValueOnce(new Error("Review status temporarily unavailable."));
    expect(await screen.findByText(/temporarily unavailable/u, {}, { timeout: 2_500 })).toBeVisible();
    expect(calls().some(({ type }) => type === "review.team.inspect")).toBe(false);
    state.report = report;
    state.activeRunId = null;
    await waitFor(() => expect(button("Review again")).toHaveFocus(), { timeout: 3_000 });
    expect(screen.queryByText(/temporarily unavailable/u)).toBeNull();
    expect(await verifiedFinding()).toBeEnabled();
    expect(calls().filter(({ type }) => type === "review.team.inspect")).toHaveLength(1);
  });

  it("distinguishes accounts on one harness in reports and the plan, and excludes unofficial endpoints from the limit", async () => {
    const report = releaseReport();
    const { props, state, claude } = fixture(report);
    const custom = gateway(claude.profile);
    const native = releaseTeam.members[1]!;
    report.team = {
      ...releaseTeam, members: [
        native,
        { ...native, role: "Portability", backendUpdatedAt: custom.updatedAt,
          route: { ...native.route, backendProfileId: custom.id, reasoningEffort: null } },
      ],
    };
    state.teams = [report.team];
    const view = render(<ReviewTeamDialog {...props} profiles={[claude.profile, custom]} claudeMaxBudgetUsd={5} />);
    await verifiedFinding();
    fireEvent.click(screen.getByText("Original reports (2)"));
    expect(screen.getByText(/#1 Security · Requested Claude · Atlas · High effort/u)).toBeVisible();
    expect(screen.getByText(/#2 Portability · Requested Research gateway · Atlas · Default effort/u)).toBeVisible();
    const changed = { ...custom, displayName: "Different account", updatedAt: "2030-01-03T03:04:05.000Z" };
    view.rerender(<ReviewTeamDialog {...props} profiles={[claude.profile, changed]} claudeMaxBudgetUsd={5} />);
    expect(screen.getByText(/#2 Portability · Requested custom:gateway · Atlas · Default effort/u)).toBeVisible();
    expect(screen.queryByText(/Different account/u)).toBeNull();
    view.rerender(<ReviewTeamDialog {...props} profiles={[claude.profile, custom]} claudeMaxBudgetUsd={5} />);
    fireEvent.click(button("Review again"));
    expect(screen.getByText("1 × Claude · Atlas · High effort")).toBeVisible();
    expect(screen.getByText("1 × Research gateway · Atlas · Default effort")).toBeVisible();
    expect(screen.getByText(/Up to \$5 per Claude reviewer, \$5 total for 1 covered reviewer. Other reviewers have no spend limit/u)).toBeVisible();
    expect(button("Start 2 reviews")).toBeEnabled();
    view.rerender(<ReviewTeamDialog {...props} profiles={[claude.profile, changed]} claudeMaxBudgetUsd={5} />);
    expect(screen.getByText("1 × custom:gateway · Atlas · Default effort")).toBeVisible();
    expect(button("Start 2 reviews")).toBeDisabled();
  });

  it("retains a custom backend timestamp through effort edits and requires confirmation if the account changed", async () => {
    const { props, calls, state, claude } = fixture();
    state.teams = [];
    const custom = gateway(claude.profile);
    const view = render(<ReviewTeamDialog {...props} profiles={[...props.profiles, custom]} />);
    fireEvent.click(await screen.findByRole("button", { name: "New team" }));
    fireEvent.change(screen.getByLabelText("Team name"), { target: { value: "Gateway" } });
    select("Provider 1", custom.id);
    select("Effort 1", "high");
    fireEvent.click(button("Save team"));
    await screen.findByRole("button", { name: "Start 1 review" });
    expect(calls().find(({ type }) => type === "review.team.save")).toMatchObject({
      payload: { draft: { members: [{ backendUpdatedAt: custom.updatedAt, route: { backendProfileId: custom.id, reasoningEffort: "high" } }] } },
    });
    fireEvent.click(button("Edit"));
    const updatedAt = "2030-03-02T03:04:05.000Z";
    view.rerender(<ReviewTeamDialog {...props} profiles={[...props.profiles, { ...custom, updatedAt }]} />);
    expect(screen.getByText(/Research gateway changed/u)).toBeVisible();
    expect(button("Save team")).toBeDisabled();
    select("Effort 1", "");
    expect(button("Save team")).toBeDisabled();
    fireEvent.click(button("Confirm backend"));
    expect(button("Save team")).toBeEnabled();
    fireEvent.click(button("Save team"));
    await screen.findByRole("button", { name: "Start 1 review" });
    expect(calls().filter(({ type }) => type === "review.team.save").at(-1)).toMatchObject({
      payload: { draft: { members: [{ backendUpdatedAt: updatedAt, route: { backendProfileId: custom.id, reasoningEffort: null } }] } },
    });
  });

  it("includes an official Anthropic endpoint in the aggregate limit for all six reviewers", async () => {
    const { props, state, claude } = fixture();
    const preset = BACKEND_PRESETS["anthropic-api-key"];
    const custom = {
      ...gateway(claude.profile), endpointIdentity: backendEndpointIdentity(normalizeBackendBaseUrl(preset.protocol, preset.baseUrl)),
    };
    const native = releaseTeam.members[1]!;
    state.teams = [{ ...releaseTeam, members: [
      { ...native, count: 3 },
      { ...native, count: 3, backendUpdatedAt: custom.updatedAt, route: { ...native.route, backendProfileId: custom.id } },
    ] }];
    render(<ReviewTeamDialog {...props} profiles={[claude.profile, custom]} claudeMaxBudgetUsd={5} />);
    expect(await screen.findByText(/Up to \$5 per Claude reviewer, \$30 total\./u)).toBeVisible();
    expect(screen.queryByText(/Other reviewers have no spend limit/u)).toBeNull();
    expect(button("Start 6 reviews")).toBeEnabled();
  });

  it("shows skipped locations in the individual report, keeps valid findings and routes retries through the full plan", async () => {
    const report = releaseReport();
    report.reviewers = [
      { status: "completed", reply: { summary: "Findings", findings: [reviewFinding] }, rejectedFindings: 2 },
      { status: "failed", message: "Reviewer timed out." },
    ];
    const { props, calls } = fixture(report);
    render(<ReviewTeamDialog {...props} />);
    expect(await verifiedFinding()).toBeEnabled();
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.getByText(/2 findings were skipped because/u)).toBeVisible();
    fireEvent.click(screen.getByText("Original reports (2)"));
    expect(screen.getByText(/1 found · 2 skipped/u)).toBeVisible();
    expect(screen.getByText("Review again opens the plan for the whole team.")).toBeVisible();
    fireEvent.click(button("Review again"));
    expect(button("Start 2 reviews")).toBeEnabled();
    expect(screen.getByText(/Each reviewer receives the diff in one request/u)).toBeVisible();
    fireEvent.click(screen.getByText("Files shared with reviewers"));
    expect(screen.getByText("parser.ts")).toBeVisible();
    expect(calls().some(({ type }) => type === "review.team.start")).toBe(false);
  });

  it("does not report a clean result if every finding had an unverifiable citation", async () => {
    const report = releaseReport();
    report.reviewers = [
      { status: "completed", reply: { summary: "One concern", findings: [] }, rejectedFindings: 1 },
      { status: "completed", reply: { summary: "OK", findings: [] } },
    ];
    const { props } = fixture(report);
    render(<ReviewTeamDialog {...props} />);
    expect(await screen.findByText(/1 finding was skipped/u)).toBeVisible();
    expect(screen.getByText(/This review is incomplete/u)).toBeVisible();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(button(draftLabel)).toBeDisabled();
  });

  it("does not claim a clean review when a reviewer failed and no one returned findings", async () => {
    const report = releaseReport();
    report.reviewers = [
      { status: "failed", message: "This reviewer timed out." }, { status: "completed", reply: { summary: "OK", findings: [] } },
    ];
    const { props } = fixture(report);
    render(<ReviewTeamDialog {...props} />);
    expect(await screen.findByText("1 of 2 finished · 1 failed")).toBeVisible();
    expect(screen.getByText(/This review is incomplete/u)).toBeVisible();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByText("All reviewers finished without reporting findings.")).toBeNull();
  });
});
