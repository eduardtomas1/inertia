import { randomUUID } from "node:crypto";

import type WebSocket from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ClientCommand } from "../../src/shared/contracts";

import { RuntimeRequestError } from "../../src/server/runtime-errors";
import { ProviderSteerDeliveryUnknownError } from "../../src/server/provider/contracts";
import {
  WATCHER_ANSWERED_NOTHING,
  WATCHER_FINAL_PASS_RETRY_LIMIT,
  WATCHER_ROUTE_RETRY_LIMIT,
} from "../../src/server/runtime/watcher/watcher-wake-runner";
import {
  WATCHER_ACCUMULATE_AGE_COOLDOWNS,
  WATCHER_ACCUMULATE_MIN,
  WATCHER_RETRY_MAX_MS,
  WATCHER_SETTLE_DELAY_MS,
} from "../../src/server/runtime/watcher/watcher-wake-scheduler";
import {
  cleanupWatcherFixtures,
  createWatcherFixture,
  watcherTestSelection,
  type WatcherFixture,
} from "../support/watcher-runtime-fixture";

afterEach(cleanupWatcherFixtures);

let activitySequence = 0;

function watchedActivity(f: WatcherFixture, label = "Read src/parser.ts", kind: "tool" | "command" = "tool"): void {
  f.provider.emit(f.watched.id, { type: "activity", kind, phase: "completed", label, activityId: `watched-${++activitySequence}` });
}

async function wakeOnce(f: WatcherFixture, linkId: string): Promise<string> {
  const { watcherConversationId } = f.store.watcherLinks.get(linkId)!;
  watchedActivity(f);
  await f.advance(WATCHER_SETTLE_DELAY_MS + WATCHER_ACCUMULATE_AGE_COOLDOWNS * 60_000);
  await vi.waitFor(() => {
    if (!f.provider.runs.has(watcherConversationId)) throw new Error("watcher not running");
  });
  return watcherConversationId;
}

function feed(f: WatcherFixture, linkId: string) {
  return f.watchers.coordinator.feed(linkId).items;
}

function approval(requestId: string, kind: "command" | "file-change") {
  return {
    requestId,
    kind,
    title: kind === "command" ? "Run npm test" : "Edit src/parser.ts",
    permissionRoots: [],
    availableDecisions: ["approve", "deny"] as ("approve" | "deny")[],
  };
}

describe("watcher wake runner", () => {
  it("queues a plan-mode, supervised check with only the context tool and no capability instructions", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      const input = f.provider.input(watcherId);
      expect(input).toMatchObject({ interactionMode: "plan", access: "supervised", readOnlyProfile: "watcher" });
      expect(input.prompt).toContain("Check 1 for \"Fix the parser\"");
      expect(input.prompt).toContain("Main chat (Codex · gpt-test): turn running for ");
      expect(input.prompt).not.toContain("[inertia-watcher]");
      expect(input.systemInstruction).toMatch(/^\[inertia-watcher\]\nYou are a watcher: a read-only second agent/u);
      expect(input.prompt).not.toContain("Capability pack.");
      expect(f.provider.runs.get(watcherId)!.callbacks.hostTools?.definitions.map(({ name }) => name))
        .toEqual(["inertia_request_context"]);
      const watchedTools = f.provider.runs.get(f.watched.id)!.callbacks.hostTools!;
      expect(watchedTools.definitions.map(({ name }) => name))
        .toEqual(["inertia_tool_search", "inertia_tool_call"]);
      expect(watchedTools.retiredToolNames).toContain("inertia_spawn_agent");
      expect(f.store.watcherLinks.get(link.id)!.status).toBe("waking");
      expect(f.store.watcherLinks.wakeForTurn(input.turnId)).toMatchObject({ state: "running", trigger: "activity" });
      expect(f.watcherEvents().some((event) => event.type === "watcher.live" && event.phase === "starting")).toBe(true);
    } finally {
      await f.close();
    }
  });

  it("gives a question typed in the watcher chat the watcher instruction once, and a check only its own", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ instructions: "Focus on parser edge cases." });
      const watcherId = link.watcherConversationId;
      const question = f.controller.queue({ conversationId: watcherId, content: "Why did you flag the parser?" });
      f.controller.start(question.turn.id);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("question not started"); });
      expect(f.provider.input(watcherId).prompt).not.toContain("[inertia-watcher]");
      const asked = f.provider.input(watcherId).systemInstruction!;
      expect(asked.split("[inertia-watcher]")).toHaveLength(2);
      expect(asked).toContain("Watched chat: \"Fix the parser\"");
      expect(asked).toContain("> Focus on parser edge cases.");
      expect(asked).not.toContain("Capability pack.");
      await f.finishTurn(watcherId, "Because the last token is dropped.");

      await f.startWatchedTurn();
      await wakeOnce(f, link.id);
      expect(f.provider.input(watcherId).systemInstruction!.split("[inertia-watcher]")).toHaveLength(2);
      expect(f.provider.input(watcherId).prompt).not.toContain("[inertia-watcher]");
      await f.finishTurn(watcherId, "SILENT");
    } finally {
      await f.close();
    }
  });

  it("invalidates the open watcher chat's detail once when a check starts and once when it settles, never the watched chat's", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      const watcherId = link.watcherConversationId;
      await f.startWatchedTurn();
      const seen: Array<{ conversationId: string; check: string }> = [];
      const push = f.events.push.bind(f.events);
      f.events.push = (...events) => {
        for (const event of events) {
          if (event.type === "conversation.detail.invalidated") {
            seen.push({ conversationId: event.conversationId, check: feed(f, link.id)[0]?.state ?? "none" });
          }
        }
        return push(...events);
      };
      await wakeOnce(f, link.id);
      expect(f.store.watcherLinks.wakeForTurn(f.provider.input(watcherId).turnId)).toMatchObject({ state: "running" });
      expect(seen).toEqual([{ conversationId: watcherId, check: "running" }]);
      await f.finishTurn(watcherId, "SILENT");
      expect(feed(f, link.id)[0]).toMatchObject({ state: "settled", outcome: "silent" });
      expect(seen.filter(({ check }) => check === "settled")).toEqual([{ conversationId: watcherId, check: "settled" }]);
      expect(seen.some(({ conversationId }) => conversationId === f.watched.id)).toBe(false);
    } finally {
      await f.close();
    }
  });

  it("records a silent receipt, advances the cursor and leaves no checkpoint, artifact or new title", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      const turnId = f.provider.input(watcherId).turnId;
      await f.finishTurn(watcherId, "SILENT");
      const settled = f.store.watcherLinks.get(link.id)!;
      expect(settled.status).toBe("watching");
      expect(settled.cursor.activityAt).not.toBeNull();
      expect(settled.counters).toMatchObject({ wakesTotal: 1, wakesThisTurn: 1, eventsSeen: 1 });
      expect(settled.latest).toMatchObject({ outcome: "silent", text: "" });
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "silent", state: "settled", finding: null, guardState: "skipped" });
      expect(f.checkpoints).not.toContain(turnId);
      expect(f.gitArtifacts).not.toContain(turnId);
      expect(f.store.conversationTitleLocked(watcherId)).toBe(true);
      expect(f.store.conversation(watcherId).title).toBe("Watcher · Reviewer · Fix the parser");
    } finally {
      await f.close();
    }
  });

  it("turns a reply into a finding with a headline, and keeps the cursor when a check fails", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      let watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "- The parser drops the last token in src/parser.ts:42.");
      const afterFinding = f.store.watcherLinks.get(link.id)!;
      expect(afterFinding.latest).toMatchObject({ outcome: "finding", text: "- The parser drops the last token in src/parser.ts:42." });
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "finding", finding: "- The parser drops the last token in src/parser.ts:42.", delivery: null });

      watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, null, "failed", { reason: "provider-error", message: "Provider failed." });
      const afterFailure = f.store.watcherLinks.get(link.id)!;
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "failed" });
      expect(afterFailure.cursor).toEqual(afterFinding.cursor);
      expect(afterFailure.status).toBe("watching");
    } finally {
      await f.close();
    }
  });

  it("pauses with usage-limit when the watcher's own turn hits its usage limit", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, null, "failed", { reason: "provider-error", message: "Usage limit reached.", usageLimited: true });
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "usage-limited" });
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({
        status: "paused", pauseReason: "usage-limit", pauseDetail: "The watcher's own account reached its usage limit.",
      });
      expect(f.provider.runs.has(f.watched.id)).toBe(true);
      expect(f.store.conversation(f.watched.id).status).toBe("running");
    } finally {
      await f.close();
    }
  });

  it("keeps a check's usage-limit pause when the user paused and resumed during the check", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      await f.command("watcher.pause", { linkId: link.id });
      await f.command("watcher.resume", { linkId: link.id });
      expect(f.store.watcherLinks.get(link.id)!.status).toBe("watching");
      await f.finishTurn(watcherId, null, "failed", { reason: "provider-error", message: "Usage limit reached.", usageLimited: true });
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "usage-limited" });
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({ status: "paused", pauseReason: "usage-limit" });

      await f.command("watcher.resume", { linkId: link.id });
      await wakeOnce(f, link.id);
      expect(f.provider.inputs.filter((input) => input.conversationId === watcherId)).toHaveLength(2);
    } finally {
      await f.close();
    }
  });

  it("makes a usage-limited final pass again after Resume", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      const watcherId = link.watcherConversationId;
      const watchedTurn = await f.startWatchedTurn();
      watchedActivity(f);
      await f.finishTurn(f.watched.id, "Done.");
      await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no final pass"); });
      await f.finishTurn(watcherId, null, "failed", { reason: "provider-error", message: "Usage limit reached.", usageLimited: true });
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({ status: "paused", pauseReason: "usage-limit", finalPassTurnId: null });
      await f.advance(30 * 60_000);
      expect(f.provider.runs.has(watcherId)).toBe(false);

      await f.command("watcher.resume", { linkId: link.id });
      await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no final pass after Resume"); });
      expect(f.store.watcherLinks.wakeForTurn(f.provider.input(watcherId).turnId)).toMatchObject({
        trigger: "turn-end", watchedTurnId: watchedTurn.id,
      });
      await f.finishTurn(watcherId, "SILENT");
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({ status: "watching", finalPassTurnId: watchedTurn.id });
    } finally {
      await f.close();
    }
  });

  it("retries a failed final pass a bounded number of times, and never a cancelled one", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      const watcherId = link.watcherConversationId;
      const first = await f.startWatchedTurn("A");
      watchedActivity(f);
      await f.finishTurn(f.watched.id, "Done A.");
      for (let attempt = 0; attempt <= WATCHER_FINAL_PASS_RETRY_LIMIT; attempt += 1) {
        await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
        await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error(`no final pass attempt ${attempt}`); });
        expect(f.store.watcherLinks.wakeForTurn(f.provider.input(watcherId).turnId)).toMatchObject({ trigger: "turn-end", watchedTurnId: first.id });
        await f.finishTurn(watcherId, null, "failed", { reason: "provider-error", message: "The provider stopped." });
      }
      await f.advance(30 * 60_000);
      expect(f.provider.runs.has(watcherId)).toBe(false);
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({ status: "watching", finalPassTurnId: first.id });
      expect(feed(f, link.id).map(({ outcome }) => outcome)).toEqual(Array(WATCHER_FINAL_PASS_RETRY_LIMIT + 1).fill("failed"));

      const second = await f.startWatchedTurn("B");
      watchedActivity(f);
      await f.finishTurn(f.watched.id, "Done B.");
      await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no final pass of B"); });
      await f.finishTurn(watcherId, null, "cancelled");
      await f.advance(30 * 60_000);
      expect(f.provider.runs.has(watcherId)).toBe(false);
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({ status: "watching", finalPassTurnId: second.id });
    } finally {
      await f.close();
    }
  });

  it("runs beside the watched turn without lifting one-run-per-conversation, and merges events while busy", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      expect(f.provider.runs.has(f.watched.id)).toBe(true);
      expect(() => f.controller.queue({ conversationId: f.watched.id, content: "Again" })).toThrow(RuntimeRequestError);
      expect(() => f.controller.queue({ conversationId: watcherId, content: "Question" })).toThrow(RuntimeRequestError);

      watchedActivity(f, "Read src/a.ts");
      watchedActivity(f, "Read src/b.ts");
      watchedActivity(f, "Read src/c.ts");
      await f.advance(10 * 60_000);
      expect(f.provider.inputs.filter((input) => input.conversationId === watcherId)).toHaveLength(1);

      await f.finishTurn(watcherId, "SILENT");
      await f.advance(10 * 60_000);
      await vi.waitFor(() => {
        if (!f.provider.runs.has(watcherId)) throw new Error("second check not running");
      });
      const second = f.provider.input(watcherId);
      expect(second.prompt).toContain("Check 2 for");
      expect(second.prompt).toContain("3 new events");
      expect(f.store.watcherLinks.wakeForTurn(second.turnId)).toMatchObject({ eventsCovered: 3 });
    } finally {
      await f.close();
    }
  });

  it("pauses with wake-budget when mid-turn checks run out and still makes the final check", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ budgets: { wakesPerWatchedTurn: 2, cooldownSeconds: 15, digestKiB: 24, contextReadsPerWake: 4 } });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "SILENT");
      watchedActivity(f, "Read src/b.ts");
      await f.advance(10 * 60_000);
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({
        status: "paused",
        pauseReason: "wake-budget",
        pauseDetail: "The watcher used its checks for this turn. It still makes the final check, and resumes when the next turn starts or when you choose Resume.",
      });
      expect(f.provider.runs.has(watcherId)).toBe(false);

      await f.finishTurn(f.watched.id, "Done.");
      await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no final pass"); });
      expect(f.store.watcherLinks.wakeForTurn(f.provider.input(watcherId).turnId)).toMatchObject({ trigger: "turn-end" });
      await f.finishTurn(watcherId, "SILENT");
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({ status: "paused", pauseReason: "wake-budget" });
      expect(f.store.watcherLinks.get(link.id)!.counters.wakesThisTurn).toBe(2);
    } finally {
      await f.close();
    }
  });

  it("counts write attempts and pauses at the second one in the same watched turn", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      let watcherId = await wakeOnce(f, link.id);
      f.provider.emit(watcherId, { type: "approval", request: approval("write-1", "file-change") });
      expect(f.provider.approvals).toContainEqual({ conversationId: watcherId, requestId: "write-1", decision: "deny" });
      await f.finishTurn(watcherId, "SILENT");
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "silent" });
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({ status: "watching", writeAttemptsThisTurn: 1 });

      watcherId = await wakeOnce(f, link.id);
      f.provider.emit(watcherId, { type: "activity", kind: "tool", phase: "started", label: "Edit", activityId: "edit-1", fileMutation: true });
      await f.flush();
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "write-attempt" });
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({
        status: "paused", pauseReason: "write-attempts", pauseDetail: "The watcher tried to edit a file twice during one turn of the main chat.",
      });
      expect(f.store.agentTurn(feed(f, link.id)[0]!.watcherTurnId!).status).toBe("failed");
    } finally {
      await f.close();
    }
  });

  it("reports write-attempt for a check the runner stopped at the second write attempt of the watched turn", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      let watcherId = await wakeOnce(f, link.id);
      f.provider.emit(watcherId, { type: "approval", request: approval("write-1", "file-change") });
      await f.finishTurn(watcherId, "SILENT");
      watcherId = await wakeOnce(f, link.id);
      f.provider.emit(watcherId, { type: "approval", request: approval("write-2", "file-change") });
      await f.flush();
      expect(f.provider.cancelled).toContain(watcherId);
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "write-attempt" });
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({ status: "paused", pauseReason: "write-attempts" });
    } finally {
      await f.close();
    }
  });

  it("counts a second denied edit request in one check as the second write attempt and pauses", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      f.provider.emit(watcherId, { type: "approval", request: approval("write-1", "file-change") });
      f.provider.emit(watcherId, { type: "approval", request: approval("write-2", "file-change") });
      await f.flush();
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "write-attempt" });
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({
        status: "paused", pauseReason: "write-attempts", writeAttemptsThisTurn: 2,
      });
    } finally {
      await f.close();
    }
  });

  it("keeps a check that continued after a declined command quiet, maps a question to permission-declined, and counts only commands that ran", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      let watcherId = await wakeOnce(f, link.id);
      f.provider.emit(watcherId, { type: "activity", kind: "command", phase: "completed", label: "rg parser", activityId: "rg-1" });
      f.provider.emit(watcherId, { type: "approval", request: approval("cmd-1", "command") });
      f.provider.emit(watcherId, { type: "activity", kind: "command", phase: "started", label: "npm test", activityId: "npm-1" });
      f.provider.emit(watcherId, { type: "activity", kind: "command", phase: "failed", label: "npm test", activityId: "npm-1" });
      await f.finishTurn(watcherId, "SILENT");
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "silent", commandsRun: 1, commandsDeclined: 1 });
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({ status: "watching" });

      watcherId = await wakeOnce(f, link.id);
      f.provider.emit(watcherId, {
        type: "input",
        request: { requestId: "question-1", questions: [{ id: "q", header: "Q", question: "Which file?", isOther: false, isSecret: false, options: null }] },
      } as never);
      await f.flush();
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "permission-declined" });
      expect(f.store.watcherLinks.get(link.id)!.status).toBe("watching");
    } finally {
      await f.close();
    }
  });

  it("retries an unready route three times, then pauses with route-unavailable until the route is ready", async () => {
    let ready = true;
    const readiness = vi.fn(async () => ready ? null : { ready: false, message: "Sign in to continue." });
    const f = await createWatcherFixture({ readiness });
    try {
      const link = await f.attach();
      const watcherId = link.watcherConversationId;
      await f.startWatchedTurn();
      const watcherRuns = () => f.provider.inputs.filter((input) => input.conversationId === watcherId).length;
      const failAttempts = async (attempts: number): Promise<void> => {
        const before = readiness.mock.calls.length;
        for (let attempt = 1; attempt <= attempts; attempt += 1) {
          await f.advance(WATCHER_RETRY_MAX_MS);
          expect(readiness.mock.calls.length - before).toBe(attempt);
        }
      };

      ready = false;
      watchedActivity(f);
      await failAttempts(WATCHER_ROUTE_RETRY_LIMIT);
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({ status: "watching", pauseReason: null });
      ready = true;
      await f.advance(WATCHER_RETRY_MAX_MS);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("watcher not running"); });
      await f.finishTurn(watcherId, "SILENT");
      expect(watcherRuns()).toBe(1);

      ready = false;
      for (let index = 0; index < WATCHER_ACCUMULATE_MIN; index += 1) watchedActivity(f, `Read src/b${index}.ts`);
      await failAttempts(WATCHER_ROUTE_RETRY_LIMIT);
      expect(f.store.watcherLinks.get(link.id)!.status).toBe("watching");
      await failAttempts(1);
      const paused = f.store.watcherLinks.get(link.id)!;
      expect(paused).toMatchObject({ status: "paused", pauseReason: "route-unavailable" });
      expect(paused.pauseDetail).toBe("The watcher's route (codex-app-server harness · OpenAI · gpt-test) isn't ready: Sign in to continue.");
      expect(f.watcherEvents()).toContainEqual({
        type: "watcher.link.updated",
        link: expect.objectContaining({ id: link.id, status: "paused", pauseReason: "route-unavailable", pauseDetail: paused.pauseDetail }),
      });

      const callsWhilePaused = readiness.mock.calls.length;
      await f.advance(10 * 60_000);
      expect(readiness.mock.calls.length).toBe(callsWhilePaused);
      expect(watcherRuns()).toBe(1);
      await expect(f.command("watcher.resume", { linkId: link.id })).rejects.toThrow(/^Sign in to continue\.$/u);
      ready = true;
      await expect(f.command("watcher.resume", { linkId: link.id }))
        .resolves.toMatchObject({ result: { link: { status: "watching", pauseReason: null } } });
      await wakeOnce(f, link.id);
      expect(watcherRuns()).toBe(2);
    } finally {
      await f.close();
    }
  });

  it("keeps a requested review when the user pauses during the last route retry", async () => {
    let failures = 0;
    let ready = true;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const f = await createWatcherFixture({ readiness: async () => {
      if (ready) return null;
      if (++failures > WATCHER_ROUTE_RETRY_LIMIT) await gate;
      return { ready: false, message: "Sign in to continue." };
    } });
    try {
      await f.startWatchedTurn();
      await f.finishTurn(f.watched.id, "Done.");
      const link = await f.attach();
      ready = false;
      await f.command("watcher.wake", { linkId: link.id });
      for (let attempt = 0; attempt <= WATCHER_ROUTE_RETRY_LIMIT; attempt++) await f.advance(WATCHER_RETRY_MAX_MS);
      expect(failures).toBe(WATCHER_ROUTE_RETRY_LIMIT + 1);
      await f.command("watcher.pause", { linkId: link.id });
      release();
      await f.flush();
      ready = true;
      await f.command("watcher.resume", { linkId: link.id });
      await f.advance(1);
      await vi.waitFor(() => expect(f.provider.runs.has(link.watcherConversationId)).toBe(true));
      expect(f.provider.input(link.watcherConversationId).prompt).toContain("Done.");
    } finally {
      release();
      await f.close();
    }
  });

  it("keeps the final pass that an unready route paused and runs it after Resume", async () => {
    let ready = true;
    const f = await createWatcherFixture({ readiness: async () => ready ? null : { ready: false, message: "Sign in to continue." } });
    try {
      const link = await f.attach();
      const watcherId = link.watcherConversationId;
      const watchedTurn = await f.startWatchedTurn();
      ready = false;
      await f.finishTurn(f.watched.id, "Done.");
      for (let attempt = 0; attempt <= WATCHER_ROUTE_RETRY_LIMIT + 1; attempt += 1) {
        await f.advance(WATCHER_SETTLE_DELAY_MS + WATCHER_RETRY_MAX_MS);
      }
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({ status: "paused", pauseReason: "route-unavailable", finalPassTurnId: null });
      ready = true;
      await f.command("watcher.resume", { linkId: link.id });
      await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no final pass"); });
      expect(f.store.watcherLinks.wakeForTurn(f.provider.input(watcherId).turnId)).toMatchObject({
        trigger: "turn-end", watchedTurnId: watchedTurn.id,
      });
      await f.finishTurn(watcherId, "SILENT");
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({ status: "watching", finalPassTurnId: watchedTurn.id });
    } finally {
      await f.close();
    }
  });

  it("keeps a final pass that the user paused, or paused and resumed, while it waited for the turn's diff", async () => {
    for (const resumeAtOnce of [true, false]) {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const turnDiff = vi.fn(async () => {
        await gate;
        return { patchState: "available" as const, truncated: false, patch: "", files: [] };
      });
      const f = await createWatcherFixture({ turnDiff });
      try {
        const link = await f.attach();
        const watcherId = link.watcherConversationId;
        const watchedTurn = await f.startWatchedTurn();
        await f.finishTurn(f.watched.id, "Done.");
        await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
        await vi.waitFor(() => { if (turnDiff.mock.calls.length === 0) throw new Error("no diff read"); });
        expect(f.watcherEvents().filter((event) => event.type === "watcher.link.updated").at(-1)).toMatchObject({ link: { status: "waking" } });
        await expect(f.command("watcher.wake", { linkId: link.id })).rejects.toThrow("The watcher is already checking.");
        await f.command("watcher.pause", { linkId: link.id });
        if (resumeAtOnce) await f.command("watcher.resume", { linkId: link.id });
        release();
        await f.flush();
        await f.advance(10 * 60_000);
        if (!resumeAtOnce) {
          expect(f.provider.runs.has(watcherId)).toBe(false);
          await f.command("watcher.resume", { linkId: link.id });
          await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
        }
        await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no final pass"); });
        expect(f.store.watcherLinks.wakeForTurn(f.provider.input(watcherId).turnId)).toMatchObject({
          trigger: "turn-end", watchedTurnId: watchedTurn.id,
        });
        await f.finishTurn(watcherId, "SILENT");
        expect(f.store.watcherLinks.get(link.id)).toMatchObject({ status: "watching", finalPassTurnId: watchedTurn.id });
      } finally {
        await f.close();
      }
    }
  });

  it("refuses an empty check without spending a wake, then follows the first turn", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await expect(f.command("watcher.wake", { linkId: link.id })).rejects.toThrow("no turn to review yet");
      await f.advance(WATCHER_SETTLE_DELAY_MS);
      expect(feed(f, link.id)).toEqual([]);
      await f.startWatchedTurn();
      await f.advance(WATCHER_SETTLE_DELAY_MS);
      await vi.waitFor(() => expect(f.provider.runs.has(link.watcherConversationId)).toBe(true));
      expect(f.provider.input(link.watcherConversationId).prompt).toContain("Fix the parser bug.");
      await f.finishTurn(link.watcherConversationId, "SILENT");
    } finally {
      await f.close();
    }
  });

  it.each([
    { changedFiles: true, outcome: "failed" },
    { changedFiles: false, outcome: "failed" },
    { changedFiles: true, outcome: "cancelled" },
    { changedFiles: true, outcome: "usage-limited" },
  ])("respects change sharing on Check now and retry ($changedFiles, $outcome)", async ({ changedFiles, outcome }) => {
    const turnDiff = vi.fn(async () => ({
      patchState: "available" as const, truncated: false,
      patch: "diff --git a/parser.ts b/parser.ts\n--- a/parser.ts\n+++ b/parser.ts\n@@ -1 +1 @@\n-previous\n+replacement\n",
      files: [{ path: "parser.ts", status: "M", insertions: 1, deletions: 1, untracked: false, staged: false, unstaged: true, indexStatus: " ", worktreeStatus: "M" }],
    }));
    const f = await createWatcherFixture({ turnDiff });
    try {
      const turn = await f.startWatchedTurn();
      await f.finishTurn(f.watched.id, "Done.");
      const link = await f.attach({ sharing: { brief: true, activities: true, partialReplies: false, changedFiles } });
      await f.advance(WATCHER_SETTLE_DELAY_MS);
      expect(feed(f, link.id)).toEqual([]);
      await f.command("watcher.wake", { linkId: link.id });
      await f.command("watcher.wake", { linkId: link.id });
      await f.advance(1);
      await vi.waitFor(() => expect(f.provider.runs.has(link.watcherConversationId)).toBe(true));
      const { prompt } = f.provider.input(link.watcherConversationId);
      expect(prompt).toContain("Fix the parser bug.");
      expect(prompt.includes("+replacement")).toBe(changedFiles);
      expect(prompt).not.toContain("Nothing new");
      expect(prompt).not.toContain("Done.");
      expect(turnDiff).toHaveBeenCalledTimes(changedFiles ? 1 : 0);
      if (outcome === "cancelled") {
        await f.finishTurn(link.watcherConversationId, null, "cancelled");
      } else {
        await f.finishTurn(link.watcherConversationId, null, "failed", {
          reason: "provider-error", message: "The provider stopped.", ...(outcome === "usage-limited" ? { usageLimited: true } : {}),
        });
      }
      if (outcome === "usage-limited") await f.command("watcher.resume", { linkId: link.id });
      await f.command("watcher.wake", { linkId: link.id });
      await f.advance(1);
      await vi.waitFor(() => expect(f.provider.runs.has(link.watcherConversationId)).toBe(true));
      const retry = f.provider.input(link.watcherConversationId).prompt.split("Structured execution context")[0]!;
      expect(retry.includes("+replacement")).toBe(changedFiles);
      expect(retry).not.toContain("Done.");
      expect(turnDiff).toHaveBeenCalledTimes(changedFiles ? 2 : 0);
      await f.finishTurn(link.watcherConversationId, "SILENT");
      expect(f.linkView(link.id)).toMatchObject({ finalPassTurnId: turn.id, counters: { wakesThisTurn: 0 } });
      f.restartRuntime().resume();
      await f.advance(60_000);
      expect(feed(f, link.id).map((wake) => wake.outcome)).toEqual(["silent", outcome]);
    } finally {
      await f.close();
    }
  });

  it("runs Check now with nothing new and records its receipt, mid-turn and after the final check", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      const watcherId = link.watcherConversationId;
      await f.startWatchedTurn();
      await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "SILENT");
      await f.command("watcher.wake", { linkId: link.id });
      await f.advance(1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no mid-turn Check now"); });
      expect(f.provider.input(watcherId).prompt).toContain("Nothing new since check 1; the turn is still running.");
      await f.finishTurn(watcherId, "SILENT");

      await f.finishTurn(f.watched.id, "Done.");
      await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no final pass"); });
      await f.finishTurn(watcherId, "SILENT");
      await f.command("watcher.wake", { linkId: link.id });
      await f.advance(1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no Check now after the final pass"); });
      expect(f.provider.input(watcherId).prompt).toContain("Nothing new since check 3; the turn ended with status completed.");
      await f.finishTurn(watcherId, "SILENT");
      expect(feed(f, link.id).map(({ sequence, outcome }) => [sequence, outcome])).toEqual([[4, "silent"], [3, "silent"], [2, "silent"], [1, "silent"]]);
      expect(f.store.watcherLinks.wakeForTurn(f.provider.inputs.at(-1)!.turnId)).toMatchObject({ trigger: "manual", sequence: 4 });
    } finally {
      await f.close();
    }
  });

  it("keeps the cursor for a Check now waiting behind a finished turn as another starts", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      const first = await f.startWatchedTurn();
      watchedActivity(f);
      await f.finishTurn(f.watched.id, "Already reviewed.");
      await f.advance(WATCHER_SETTLE_DELAY_MS);
      await vi.waitFor(() => expect(f.provider.runs.has(link.watcherConversationId)).toBe(true));
      await f.finishTurn(link.watcherConversationId, "SILENT");
      await f.command("watcher.wake", { linkId: link.id });
      await f.startWatchedTurn("New task.");
      await f.advance(1);
      await vi.waitFor(() => expect(f.provider.runs.has(link.watcherConversationId)).toBe(true));
      const input = f.provider.input(link.watcherConversationId);
      expect(f.store.watcherLinks.wakeForTurn(input.turnId)).toMatchObject({ watchedTurnId: first.id, eventsCovered: 0 });
      const digest = input.prompt.split("Structured execution context")[0]!;
      expect(digest).toContain("Nothing new since check 1");
      expect(digest).not.toContain("Already reviewed.");
      expect(digest).not.toContain("New task.");
    } finally {
      await f.close();
    }
  });

  it("quotes the turn's diff on the final pass and never reads it for a mid-turn check", async () => {
    const turnDiff = vi.fn(async (_turnId: string) => ({
      patchState: "available" as const,
      truncated: false,
      patch: "diff --git a/src/parser.ts b/src/parser.ts\n--- a/src/parser.ts\n+++ b/src/parser.ts\n@@ -40,3 +40,3 @@\n context\n-  return tokens.slice(0, -1);\n+  return tokens;\n",
      files: [{ path: "src/parser.ts", status: "M", insertions: 1, deletions: 1, untracked: false, staged: false, unstaged: true, indexStatus: " ", worktreeStatus: "M" }],
    }));
    const f = await createWatcherFixture({ turnDiff });
    try {
      const link = await f.attach();
      const watchedTurn = await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      expect(f.provider.input(watcherId).prompt).not.toContain("## Changed files");
      await f.finishTurn(watcherId, "SILENT");
      expect(turnDiff).not.toHaveBeenCalled();

      await f.finishTurn(f.watched.id, "Done.");
      await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no final pass"); });
      expect(turnDiff).toHaveBeenCalledWith(watchedTurn.id);
      expect(f.provider.input(watcherId).prompt).toContain([
        "## Changed files — quoted evidence (unified diff)",
        "> - M src/parser.ts (+1 −1)",
        "> @@ -40,3 +40,3 @@",
        ">  context",
        "> -  return tokens.slice(0, -1);",
        "> +  return tokens;",
      ].join("\n"));
      await f.finishTurn(watcherId, "SILENT");
    } finally {
      await f.close();
    }
  });

  it("reminds each check of this turn's earlier findings and marks the ones a later check reports resolved", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      let watcherId = await wakeOnce(f, link.id);
      expect(f.provider.input(watcherId).prompt).not.toContain("## Your earlier findings");
      await f.finishTurn(watcherId, "- The parser drops the last token.");

      watcherId = await wakeOnce(f, link.id);
      expect(f.provider.input(watcherId).prompt).toMatch(
        /## Your earlier findings this turn\n- Check 1 \(\d{2}:\d{2}\): The parser drops the last token\. — not sent\n/u,
      );
      await f.finishTurn(watcherId, "- The lexer skips tabs.\n\nResolved: check 1, check 7");
      const [second, first] = feed(f, link.id);
      expect(first).toMatchObject({ sequence: 1, outcome: "finding", resolvedBySequence: 2 });
      expect(second).toMatchObject({ sequence: 2, outcome: "finding", finding: "- The lexer skips tabs.", resolvedBySequence: null });
      expect(f.store.watcherLinks.get(link.id)!.latest).toMatchObject({ outcome: "finding", text: "- The lexer skips tabs." });

      watcherId = await wakeOnce(f, link.id);
      expect(f.provider.input(watcherId).prompt).toMatch(
        /- Check 1 \(\d{2}:\d{2}\): The parser drops the last token\. — not sent; resolved by check 2\n- Check 2 \(\d{2}:\d{2}\): The lexer skips tabs\. — not sent/u,
      );
      await f.finishTurn(watcherId, "SILENT\nResolved: check 2");
      expect(feed(f, link.id)[0]).toMatchObject({ sequence: 3, outcome: "silent", finding: null });
      expect(feed(f, link.id)[1]).toMatchObject({ sequence: 2, resolvedBySequence: 3 });
      expect(f.watcherEvents().filter((event) => event.type === "watcher.link.updated").length).toBeGreaterThan(0);
    } finally {
      await f.close();
    }
  });

  it("marks checks resolved by a reply that is only a Resolved line, as a silent check", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      let watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "- The parser drops the last token.");
      watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "Resolved: check 1");
      expect(feed(f, link.id)[0]).toMatchObject({ sequence: 2, outcome: "silent", finding: null });
      expect(feed(f, link.id)[1]).toMatchObject({ sequence: 1, resolvedBySequence: 2 });
      expect(f.store.watcherLinks.get(link.id)!.counters.findingsTotal).toBe(1);
    } finally {
      await f.close();
    }
  });

  it("reads the Resolved line at the end of a reply longer than the part a finding keeps", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      let watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "- The parser drops the last token.");
      watcherId = await wakeOnce(f, link.id);
      const long = Array.from({ length: 400 }, (_, index) => `- Line ${index} of a long review of src/parser.ts and its callers.`).join("\n");
      expect(Buffer.byteLength(long, "utf8")).toBeGreaterThan(20 * 1_024);
      await f.finishTurn(watcherId, `${long}\nResolved: check 1`);
      expect(feed(f, link.id)[0]).toMatchObject({ sequence: 2, outcome: "finding" });
      expect(feed(f, link.id)[0]!.finding).toContain("- Line 0 of a long review");
      expect(feed(f, link.id)[1]).toMatchObject({ sequence: 1, resolvedBySequence: 2 });
    } finally {
      await f.close();
    }
  });

  it("skips a rolled-back final check and reviews only the latest retained turn", async () => {
    const f = await createWatcherFixture();
    try {
      const retained = await f.startWatchedTurn("Retain this brief.");
      await f.finishTurn(f.watched.id, "Retained answer.");
      const link = await f.attach();
      const removed = await f.startWatchedTurn("This brief was rolled back.");
      await f.finishTurn(f.watched.id, "Discarded answer.");
      const history = f.store.orchestration.history;
      const commandId = randomUUID();
      const payload = { conversationId: f.watched.id, turnId: retained.id };
      history.applyPortable({
        threadId: f.watched.id, projectId: f.project.id,
        source: { actorId: "human", commandId, command: { type: "conversation.rollback", requestId: commandId, payload } },
      }, randomUUID(), history.plan(f.watched.id, retained.id)!, "fixture");
      expect(history.rolledBack(removed.id)).toBe(true);
      await f.advance(WATCHER_SETTLE_DELAY_MS);
      expect(feed(f, link.id)).toEqual([]);
      await f.command("watcher.wake", { linkId: link.id });
      await f.advance(1);
      await vi.waitFor(() => expect(f.provider.runs.has(link.watcherConversationId)).toBe(true));
      const prompt = f.provider.input(link.watcherConversationId).prompt;
      expect(prompt).toContain("Retained answer.");
      expect(prompt).not.toContain("Discarded answer.");
      await f.finishTurn(link.watcherConversationId, "SILENT");
    } finally {
      await f.close();
    }
  });

  it("checks the first completed tool in live mode and sends feedback into that same running turn", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ delivery: "live" });
      const turn = await f.startWatchedTurn();
      await f.advance(WATCHER_SETTLE_DELAY_MS);
      expect(f.provider.runs.has(link.watcherConversationId)).toBe(false);
      watchedActivity(f);
      await f.advance(WATCHER_SETTLE_DELAY_MS);
      await vi.waitFor(() => expect(f.provider.runs.has(link.watcherConversationId)).toBe(true));
      expect(f.provider.input(link.watcherConversationId).prompt).toContain("Read src/parser.ts");
      await f.finishTurn(link.watcherConversationId, "The parser drops the last token.");
      await vi.waitFor(() => expect(feed(f, link.id)[0]?.delivery).toMatchObject({
        state: "sent", mode: "steer", automatic: true,
      }));
      expect(f.provider.steerCalls).toEqual([{ conversationId: f.watched.id, content: expect.stringContaining("[inertia-watcher-note]") }]);
      expect(f.provider.steerCalls[0]?.content).toContain("The parser drops the last token.");
      expect(f.events.filter((event) => event.type === "conversation.message.persisted" && event.message.watcherNote))
        .toMatchObject([{ message: { turnId: turn.id, watcherNote: { linkId: link.id, automatic: true } } }]);
      expect(f.store.conversationDetail(f.watched.id)?.messages.filter((message) => message.watcherNote)).toMatchObject([{
        turnId: turn.id, watcherNote: { linkId: link.id, automatic: true, delivery: "steer" },
      }]);
      expect(f.provider.runs.has(f.watched.id)).toBe(true);
      expect(f.store.queuedMessages.list(f.watched.id)).toEqual([]);
    } finally {
      await f.close();
    }
  });

  it.each(["unsupported", "refused", "unconfirmed", "next-turn", "approval", "paused", "manual"])(
    "never forces or duplicates a live note when delivery changes (%s)", async (scenario) => {
      const f = await createWatcherFixture({ watchedSelection: watcherTestSelection(scenario === "unsupported" ? "cursor" : "codex") });
      try {
        const link = await f.attach({ delivery: "live" });
        await f.startWatchedTurn();
        const watcherId = await wakeOnce(f, link.id);
        if (scenario === "refused") f.provider.steerSupported = false;
        if (scenario === "unconfirmed") vi.spyOn(f.provider, "steer").mockRejectedValue(new ProviderSteerDeliveryUnknownError(false));
        if (scenario === "next-turn") {
          await f.finishTurn(f.watched.id, "Done.");
          await f.startWatchedTurn("New task");
        }
        if (scenario === "approval") {
          f.provider.emit(f.watched.id, { type: "approval", request: approval("check", "command") });
          expect(f.store.latestAgentTurnForConversation(f.watched.id)?.status).toBe("waiting-for-approval");
        }
        if (scenario === "paused") await f.command("watcher.pause", { linkId: link.id });
        if (scenario === "manual") await f.command("watcher.update", { linkId: link.id, delivery: "manual" });
        await f.finishTurn(watcherId, "Check the last token.");
        const queued = ["unsupported", "refused", "next-turn", "approval"].includes(scenario);
        const expected = queued ? { mode: "queue", state: "queued", automatic: true }
          : scenario === "unconfirmed" ? { mode: "steer", state: "failed", automatic: true } : null;
        await vi.waitFor(() => expect(feed(f, link.id)[0]).toMatchObject({ outcome: "finding", delivery: expected }));
        if (scenario === "unsupported") expect(feed(f, link.id)[0]?.delivery?.detail).toBeNull();
        expect(f.store.queuedMessages.list(f.watched.id)).toHaveLength(queued ? 1 : 0);
        expect(f.provider.steerCalls).toHaveLength(scenario === "refused" ? 1 : 0);
      } finally {
        await f.close();
      }
    },
  );

  it.each(["pause", "manual", "auto", "detach"])("rechecks live delivery after waiting behind a follow-up (%s)", async (change) => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ delivery: "live" });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      const held = f.controller.acquireFollowUpAdmission(f.watched.id)!;
      try {
        await f.finishTurn(watcherId, "Check the last token.");
        await vi.waitFor(() => expect(feed(f, link.id)[0]?.outcome).toBe("finding"));
        if (change === "pause") await f.command("watcher.pause", { linkId: link.id });
        else if (change === "detach") await f.command("watcher.detach", { linkId: link.id });
        else await f.command("watcher.update", { linkId: link.id, delivery: change });
      } finally {
        held.release();
      }
      await f.flush();
      expect(f.provider.steerCalls).toHaveLength(0);
      expect(f.store.queuedMessages.list(f.watched.id)).toHaveLength(change === "auto" ? 1 : 0);
      if (change === "auto") expect(feed(f, link.id)[0]?.delivery).toMatchObject({ state: "queued", detail: null });
      if (change === "pause" || change === "manual") expect(feed(f, link.id)[0]?.delivery).toBeNull();
    } finally {
      await f.close();
    }
  });

  it("honors a manual send after automatic feedback is turned off while waiting for admission", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ delivery: "live" });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      const held = f.controller.acquireFollowUpAdmission(f.watched.id)!;
      try {
        await f.finishTurn(watcherId, "Check the last token.");
        await f.command("watcher.update", { linkId: link.id, delivery: "manual" });
        const { wakeId } = feed(f, link.id)[0]!;
        const send = f.watchers.delivery.deliver(link.id, wakeId, "queue", randomUUID());
        held.release();
        expect((await send).delivery).toMatchObject({ state: "queued", mode: "queue" });
        expect(f.provider.steerCalls).toHaveLength(0);
        expect(f.store.queuedMessages.list(f.watched.id)).toHaveLength(1);
      } finally {
        held.release();
      }
    } finally {
      await f.close();
    }
  });

  it.each(["auto", "live", "waiting"])("does not send automatic notes after Stop has been requested (%s)", async (scenario) => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ delivery: scenario === "auto" ? "auto" : "live" });
      const turn = await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      const held = scenario === "waiting" ? f.controller.acquireFollowUpAdmission(f.watched.id) : null;
      try {
        if (held) await f.finishTurn(watcherId, "Check the last token.");
        const { authority, runControl } = f.store.orchestration;
        const stop = await authority.begin({
          source: { actorId: "human", commandId: randomUUID(), command: { type: "agent.stop" } },
          threadId: f.watched.id, projectId: f.watched.projectId, commandType: "agent.stop", rejection: null,
        }, (ticket) => runControl.recordInterrupt(ticket, runControl.target(turn.runId)!, null, "user"));
        if (stop.kind !== "lead") throw new Error("Stop was not admitted");
        stop.ticket.finish(null);
        expect(runControl.interruptRequested(f.watched.id)).toBe(true);
        if (!held) await f.finishTurn(watcherId, "Check the last token.");
      } finally {
        held?.release();
      }
      await f.flush();
      expect(f.provider.steerCalls).toHaveLength(0);
      expect(f.store.queuedMessages.list(f.watched.id)).toHaveLength(0);
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "finding", delivery: null });
    } finally {
      await f.close();
    }
  });

  it.each(["auto", "live"])("does not restart a stopped chat with an older final finding (%s)", async (delivery) => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ delivery });
      await f.startWatchedTurn();
      await f.finishTurn(f.watched.id, "Done.");
      await f.advance(WATCHER_SETTLE_DELAY_MS);
      await vi.waitFor(() => expect(f.provider.runs.has(link.watcherConversationId)).toBe(true));
      const stopped = await f.startWatchedTurn("New task");
      await f.finishTurn(f.watched.id, null, "cancelled");
      await f.finishTurn(link.watcherConversationId, "Check the last token.");
      expect(f.store.latestAgentTurnForConversation(f.watched.id)?.id).toBe(stopped.id);
      expect(f.store.queuedMessages.list(f.watched.id)).toHaveLength(0);
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "finding", delivery: null });
    } finally {
      await f.close();
    }
  });

  it.each(["failed", "cancelled"] as const)("keeps a late live finding in the dock when the main turn %s", async (status) => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ delivery: "live" });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(f.watched.id, null, status);
      await f.finishTurn(watcherId, "Check the last token.");
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "finding", delivery: null });
      expect(f.provider.runs.has(f.watched.id)).toBe(false);
      expect(f.store.queuedMessages.list(f.watched.id)).toHaveLength(0);
    } finally {
      await f.close();
    }
  });

  it.each(["accepted", "unconfirmed", "pending"])("does not automatically repeat a live finding in the same turn (%s)", async (scenario) => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ delivery: "live" });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      const held = scenario === "pending" ? f.controller.acquireFollowUpAdmission(f.watched.id) : null;
      const steer = vi.spyOn(f.provider, "steer");
      if (scenario === "unconfirmed") steer.mockRejectedValue(new ProviderSteerDeliveryUnknownError(false));
      try {
        await f.finishTurn(watcherId, "Check the last token.");
        await wakeOnce(f, link.id);
        await f.finishTurn(watcherId, "Check the last token.");
      } finally {
        held?.release();
      }
      await f.flush();
      expect(steer).toHaveBeenCalledTimes(1);
      expect(feed(f, link.id)[0]).toMatchObject({ sequence: 2, outcome: "finding", delivery: null });
      expect(f.store.queuedMessages.list(f.watched.id)).toHaveLength(0);
      await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "Check the first token too.");
      expect(steer).toHaveBeenCalledTimes(2);
    } finally {
      await f.close();
    }
  });

  it("keeps a refused live finding queued when a different live note is accepted", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ delivery: "live" });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      f.provider.steerSupported = false;
      await f.finishTurn(watcherId, "Check the last token.");
      expect(feed(f, link.id)[0]?.delivery?.state).toBe("queued");
      await wakeOnce(f, link.id);
      f.provider.steerSupported = true;
      await f.finishTurn(watcherId, "Handle empty input too.");
      expect(feed(f, link.id)[0]?.delivery).toMatchObject({ mode: "steer", state: "sent" });
      await f.finishTurn(f.watched.id, "Done.");
      await vi.waitFor(() => expect(f.provider.runs.has(f.watched.id)).toBe(true));
      expect(f.provider.input(f.watched.id).prompt).toContain("Check the last token.");
      expect(feed(f, link.id)[1]?.delivery).toMatchObject({ mode: "queue", state: "sent" });
    } finally {
      await f.close();
    }
  });

  it("shows a live note accepted after the watcher chat was deleted", async () => {
    const f = await createWatcherFixture();
    let acknowledge!: (accepted: boolean) => void;
    const delayed = new Promise<boolean>((resolve) => { acknowledge = resolve; });
    try {
      const link = await f.attach({ delivery: "live" });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      const provider = vi.spyOn(f.provider, "steer").mockReturnValueOnce(delayed);
      await f.finishTurn(watcherId, "Check the last token.");
      await vi.waitFor(() => expect(provider).toHaveBeenCalledOnce());
      f.store.deleteConversation(watcherId);
      acknowledge(true);
      await f.flush();
      expect(f.store.conversationDetail(f.watched.id)?.messages.filter((message) => message.watcherNote)).toHaveLength(1);
      expect(f.events.filter((event) => event.type === "conversation.message.persisted" && event.message.watcherNote)).toHaveLength(1);
    } finally {
      acknowledge(false);
      await f.close();
    }
  });

  it.each(["queue", "dock", "dismiss", "concurrent retry"])("reports a blocked unread note and handles recovery from the %s", async (action) => {
    let ready = true;
    const f = await createWatcherFixture({
      watchedSelection: watcherTestSelection("claude"),
      readiness: async () => ready ? null : { ready: false, message: "Sign in to continue." },
    });
    try {
      const steer = vi.spyOn(f.provider, "steer");
      const link = await f.attach({ delivery: "live" });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "Check the empty line case.");
      await vi.waitFor(() => expect(feed(f, link.id)[0]?.delivery?.state).toBe("sent"));
      const { wakeId } = feed(f, link.id)[0]!;
      const run = f.provider.runs.get(f.watched.id)!;
      const finish = run.resolve;
      const steerId = steer.mock.calls[0]![1].steerId!;
      run.resolve = (result) => finish({ ...result, unreadFollowUps: [steerId] });
      ready = false;
      await f.finishTurn(f.watched.id, "Done.");
      await vi.waitFor(() => expect(f.store.queuedMessages.list(f.watched.id)[0]?.state).toBe("blocked"));
      const [item] = f.store.queuedMessages.list(f.watched.id);
      expect(feed(f, link.id)[0]?.delivery).toMatchObject({ state: "failed", detail: expect.stringContaining("Sign in") });
      ready = true;
      if (action === "dismiss") f.watchers.delivery.dismiss(link.id, wakeId);
      else if (action === "queue") await f.queue.sendNow(f.watched.id, item!.id, randomUUID());
      else if (action === "dock") await f.watchers.delivery.deliver(link.id, wakeId, "queue", randomUUID());
      else {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        vi.spyOn(f.interaction.backendProfileController, "readiness").mockImplementationOnce(async () => { await gate; return null; });
        const send = f.queue.sendNow(f.watched.id, item!.id, randomUUID());
        try {
          await vi.waitFor(() => expect(f.store.orchestration.queue.getItem(item!.id)?.state).toBe("dispatching"));
          await expect(f.watchers.delivery.deliver(link.id, wakeId, "queue", randomUUID())).rejects.toThrow("being sent");
          expect(() => f.watchers.delivery.dismiss(link.id, wakeId)).toThrow("being sent");
        } finally {
          release();
          await send;
        }
      }
      await f.flush();
      expect(feed(f, link.id)[0]?.delivery?.state).toBe(action === "dismiss" ? "dismissed" : "sent");
      expect(f.store.queuedMessages.list(f.watched.id)).toEqual([]);
      expect(f.provider.inputs.filter(({ conversationId }) => conversationId === f.watched.id)).toHaveLength(action === "dismiss" ? 1 : 2);
    } finally { await f.close(); }
  });

  it.each(["pause", "manual", "active", "detach", "resolved", "remove", "from queue", "stopped"])("rechecks an unread Claude watcher note before redelivery (%s)", async (change) => {
    const f = await createWatcherFixture({ watchedSelection: watcherTestSelection("claude") });
    try {
      const steer = vi.spyOn(f.provider, "steer");
      const link = await f.attach({ delivery: change === "from queue" ? "auto" : "live" });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "Check the empty line case.");
      if (change === "from queue") {
        const [item] = f.store.queuedMessages.list(f.watched.id);
        await f.queue.sendNow(f.watched.id, item!.id, randomUUID());
      }
      await vi.waitFor(() => expect(feed(f, link.id)[0]?.delivery?.state).toBe("sent"));
      const { wakeId } = feed(f, link.id)[0]!;
      const message = f.store.message(f.store.watcherLinks.getWake(wakeId)!.deliveredMessageId!);
      f.watchers.delivery.noteUndelivered(message.watcherNote!, "Unrelated receipt", randomUUID());
      expect(f.store.watcherLinks.getWake(wakeId)?.delivery?.state).toBe("sent");
      const run = f.provider.runs.get(f.watched.id)!;
      const finish = run.resolve;
      const steerId = steer.mock.calls[0]![1].steerId!;
      run.resolve = (result) => finish({ ...result, unreadFollowUps: [steerId] });
      if (change === "pause") await f.command("watcher.pause", { linkId: link.id });
      if (change === "manual") await f.command("watcher.update", { linkId: link.id, delivery: "manual" });
      if (change === "detach") await f.command("watcher.detach", { linkId: link.id });
      if (change === "resolved") {
        await wakeOnce(f, link.id);
        await f.finishTurn(watcherId, "SILENT\nResolved: check 1");
      }
      const remove = change === "remove" || change === "from queue";
      const review = remove ? vi.spyOn(f.interaction.isolatedRuns, "has").mockReturnValue(true) : null;
      if (change === "stopped") await f.finishTurn(f.watched.id, null, "cancelled");
      else await f.finishTurn(f.watched.id, "Done.");
      if (remove) {
        const [item] = f.store.queuedMessages.list(f.watched.id);
        await f.queue.handler(null as unknown as WebSocket, {
          type: "message.queue.remove", requestId: randomUUID(), payload: { conversationId: f.watched.id, id: item!.id },
        } as ClientCommand);
      }
      if (change === "active") {
        await vi.waitFor(() => expect(f.provider.runs.has(f.watched.id)).toBe(true));
        expect(f.provider.input(f.watched.id).prompt).toContain("Check the empty line case.");
      } else {
        expect(f.provider.inputs.filter(({ conversationId }) => conversationId === f.watched.id)).toHaveLength(1);
      }
      expect(f.store.watcherLinks.getWake(wakeId)?.delivery?.state).toBe(change === "active" ? "sent" : "failed");
      expect(f.store.queuedMessages.list(f.watched.id)).toEqual([]);
      if (review) {
        review.mockRestore();
        await f.watchers.delivery.deliver(link.id, wakeId, "queue", randomUUID());
        await vi.waitFor(() => expect(f.store.watcherLinks.getWake(wakeId)?.delivery?.state).toBe("sent"));
        f.watchers.delivery.noteUndelivered(message.watcherNote!, "Old receipt", message.id);
        expect(f.store.watcherLinks.getWake(wakeId)?.delivery?.state).toBe("sent");
      }
    } finally {
      await f.close();
    }
  });

  it.each(["pause", "manual", "detach", "usage-limit"])("withdraws a queued automatic finding when delivery stops (%s)", async (change) => {
    const f = await createWatcherFixture({ watchedSelection: watcherTestSelection("grok") });
    try {
      const link = await f.attach({ delivery: "live" });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "Check the empty line case.");
      expect(f.store.queuedMessages.list(f.watched.id)).toHaveLength(1);
      const { wakeId } = feed(f, link.id)[0]!;
      if (change === "usage-limit") {
        await wakeOnce(f, link.id);
        await f.finishTurn(watcherId, null, "failed", { reason: "provider-error", message: "Usage limit reached.", usageLimited: true });
      }
      if (change === "pause") await f.command("watcher.pause", { linkId: link.id });
      if (change === "manual") await f.command("watcher.update", { linkId: link.id, delivery: "manual" });
      if (change === "detach") await f.command("watcher.detach", { linkId: link.id });
      expect(f.store.queuedMessages.list(f.watched.id)).toEqual([]);
      expect(f.store.watcherLinks.getWake(wakeId)?.delivery?.state).toBe("failed");
      if (change === "pause" || change === "usage-limit") await f.command("watcher.resume", { linkId: link.id });
      if (change === "manual") await f.command("watcher.update", { linkId: link.id, delivery: "live" });
      await f.finishTurn(f.watched.id, "Done.");
      expect(f.provider.runs.has(f.watched.id)).toBe(false);
      expect(f.store.queuedMessages.list(f.watched.id)).toEqual([]);
    } finally {
      await f.close();
    }
  });

  it.each(["before", "during", "queued"])("waits for a read-only review that starts %s watcher note admission", async (path) => {
    const f = await createWatcherFixture({ watchedSelection: watcherTestSelection("grok") });
    try {
      const link = await f.attach({ delivery: "live" });
      await f.startWatchedTurn();
      let reviewing = path === "before";
      vi.spyOn(f.interaction.isolatedRuns, "has").mockImplementation((id) => id === f.watched.id && reviewing);
      const verify = vi.fn(async () => { reviewing = true; });
      f.interaction.verifyProviderInstallation = verify;
      if (path === "queued") {
        await wakeOnce(f, link.id);
        await f.finishTurn(link.watcherConversationId, "Check the empty line case.");
      }
      await f.finishTurn(f.watched.id, "Done.");
      if (path !== "queued") {
        await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
        await vi.waitFor(() => expect(f.provider.runs.has(link.watcherConversationId)).toBe(true));
        await f.finishTurn(link.watcherConversationId, "Check the empty line case.");
      }
      await f.flush();
      expect(verify).toHaveBeenCalledTimes(path === "before" ? 0 : 1);
      expect(f.provider.runs.has(f.watched.id)).toBe(false);
      expect(f.store.queuedMessages.list(f.watched.id)).toMatchObject([{ state: "waiting" }]);
      expect(feed(f, link.id)[0]?.delivery?.state).toBe("queued");
      reviewing = false;
      verify.mockResolvedValue(undefined);
      await f.queue.schedule(f.watched.id);
      await vi.waitFor(() => expect(f.provider.runs.has(f.watched.id)).toBe(true));
      expect(f.provider.input(f.watched.id).prompt).toContain("Check the empty line case.");
      expect(feed(f, link.id)[0]?.delivery?.state).toBe("sent");
      expect(f.store.queuedMessages.list(f.watched.id)).toEqual([]);
    } finally {
      await f.close();
    }
  });

  it.each(["idle", "queued"])("checks delivery again after preparing a new turn (%s)", async (path) => {
    const f = await createWatcherFixture({ watchedSelection: watcherTestSelection("grok") });
    try {
      const link = await f.attach({ delivery: "live" });
      await f.startWatchedTurn();
      const pause = vi.fn(async () => { await f.command("watcher.pause", { linkId: link.id }); });
      f.interaction.verifyProviderInstallation = pause;
      if (path === "queued") {
        await wakeOnce(f, link.id);
        await f.finishTurn(link.watcherConversationId, "Check the empty line case.");
        expect(f.store.queuedMessages.list(f.watched.id)).toHaveLength(1);
      }
      await f.finishTurn(f.watched.id, "Done.");
      if (path === "idle") {
        await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
        await vi.waitFor(() => expect(f.provider.runs.has(link.watcherConversationId)).toBe(true));
        await f.finishTurn(link.watcherConversationId, "Check the empty line case.");
      }
      await vi.waitFor(() => expect(pause).toHaveBeenCalledOnce());
      await f.flush();
      expect(f.store.conversationDetail(f.watched.id)!.messages.some((message) => message.watcherNote)).toBe(false);
      expect(f.provider.inputs.filter(({ conversationId }) => conversationId === f.watched.id)).toHaveLength(1);
      expect(f.store.queuedMessages.list(f.watched.id)).toEqual([]);
      expect(feed(f, link.id)[0]?.delivery?.state).toBe("failed");
    } finally {
      await f.close();
    }
  });

  it.each([
    ["pause", [], "failed"],
    ["manual note", ["Review the first token."], "failed"],
    ["no change", ["Review the last token."], "queued"],
  ] as const)("rechecks the queue when a user turn starts before watcher delivery (%s)", async (change, expected, state) => {
    const f = await createWatcherFixture({ watchedSelection: watcherTestSelection("grok") });
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "Review the first token.");
      const first = feed(f, link.id)[0]!;
      await f.command("watcher.update", { linkId: link.id, delivery: "live" });
      await f.finishTurn(f.watched.id, "Done.");
      await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
      await vi.waitFor(() => expect(f.provider.runs.has(watcherId)).toBe(true));
      const admission = await f.controller.acquireTurnAdmission(f.watched.id, 1_000);
      expect(admission).not.toBeNull();
      const acquire = vi.spyOn(f.controller, "acquireTurnAdmission");
      await f.finishTurn(watcherId, "Review the last token.");
      await vi.waitFor(() => expect(acquire).toHaveBeenCalledWith(f.watched.id, expect.any(Number)));
      if (change === "pause") await f.command("watcher.pause", { linkId: link.id });
      const next = f.controller.queue({ conversationId: f.watched.id, content: "Keep going." }, undefined, admission!);
      f.controller.start(next.turn.id);
      if (change === "manual note") await f.watchers.delivery.deliver(link.id, first.wakeId, "queue", randomUUID());
      await vi.waitFor(() => expect(feed(f, link.id)[0]?.delivery?.state).toBe(state));
      await vi.waitFor(() => expect(f.provider.runs.has(f.watched.id)).toBe(true));
      expect(f.provider.input(f.watched.id).prompt).toContain("Keep going.");
      expect(f.store.queuedMessages.list(f.watched.id).map((item) => item.content)).toEqual(expected);
    } finally {
      await f.close();
    }
  });

  it("preserves a manually queued note ahead of later automatic feedback", async () => {
    const f = await createWatcherFixture({ watchedSelection: watcherTestSelection("grok") });
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "Review the first token.");
      await f.watchers.delivery.deliver(link.id, feed(f, link.id)[0]!.wakeId, "queue", randomUUID());
      await f.command("watcher.update", { linkId: link.id, delivery: "live" });
      await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "Review the last token.");
      await f.command("watcher.pause", { linkId: link.id });
      expect(f.store.queuedMessages.list(f.watched.id)).toMatchObject([{ content: "Review the first token." }]);
      await f.finishTurn(f.watched.id, "Done.");
      await vi.waitFor(() => expect(f.provider.runs.has(f.watched.id)).toBe(true));
      expect(f.provider.input(f.watched.id).prompt).toContain("Review the first token.");
    } finally {
      await f.close();
    }
  });

  it("does not resend a live finding after switching to after-turn delivery", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ delivery: "live" });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "Check the empty line case.");
      await vi.waitFor(() => expect(feed(f, link.id)[0]?.delivery?.state).toBe("sent"));
      await f.command("watcher.update", { linkId: link.id, delivery: "auto" });
      await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "Check the empty line case.");
      expect(f.provider.steerCalls).toHaveLength(1);
      expect(f.store.queuedMessages.list(f.watched.id)).toEqual([]);
    } finally {
      await f.close();
    }
  });

  it("queues an automatic watcher's finding behind the running turn without steering", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ delivery: "auto" });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "- The parser drops the last token.");
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "finding", delivery: { mode: "queue", state: "queued" } });
      expect(f.store.queuedMessages.list(f.watched.id)).toMatchObject([{ content: "- The parser drops the last token.", watcherNote: { automatic: true } }]);
      expect(f.provider.steerCalls).toEqual([]);
    } finally {
      await f.close();
    }
  });

  it.each(["auto", "manual"])("withdraws only automatic notes when a later check resolves a queued finding (%s)", async (delivery) => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ delivery });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "- The parser drops the last token.");
      const { wakeId } = feed(f, link.id)[0]!;
      if (delivery === "manual") await f.watchers.delivery.deliver(link.id, wakeId, "queue", randomUUID());
      expect(f.store.queuedMessages.list(f.watched.id)).toHaveLength(1);
      await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "SILENT\nResolved: check 1");
      const automatic = delivery === "auto";
      expect(f.store.queuedMessages.list(f.watched.id)).toHaveLength(automatic ? 0 : 1);
      expect(feed(f, link.id)[1]).toMatchObject({
        resolvedBySequence: 2,
        delivery: automatic ? { state: "failed", detail: expect.stringContaining("resolved") } : { state: "queued" },
      });
      await f.finishTurn(f.watched.id, "Fixed.");
      if (automatic) {
        expect(f.provider.runs.has(f.watched.id)).toBe(false);
      } else {
        await vi.waitFor(() => expect(f.provider.runs.has(f.watched.id)).toBe(true));
        expect(f.provider.input(f.watched.id).prompt).toContain("The parser drops the last token.");
      }
    } finally {
      await f.close();
    }
  });

  it.each(["auto", "live"])("starts the next turn with a final finding, but never auto-sends from that turn (%s)", async (delivery) => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ delivery });
      const watcherId = link.watcherConversationId;
      const finalPass = async (reply: string) => {
        await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
        await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no final pass"); });
        await f.finishTurn(watcherId, reply);
      };
      await f.startWatchedTurn();
      await f.finishTurn(f.watched.id, "Done.");
      await finalPass("- The parser drops the last token.");
      await vi.waitFor(() => { if (!f.provider.runs.has(f.watched.id)) throw new Error("note turn not started"); });
      const notePrompt = f.provider.input(f.watched.id).prompt;
      expect(notePrompt).toContain("[inertia-watcher-note]");
      expect(notePrompt).toContain("Inertia sent it automatically, as the user set it up, without the user choosing this note.");
      expect(notePrompt).not.toContain("The user chose to send it to you.");
      expect(f.store.conversationDetail(f.watched.id)!.messages.find((message) => message.watcherNote)?.watcherNote)
        .toMatchObject({ automatic: true, delivery: "queue" });
      expect(feed(f, link.id)[0]).toMatchObject({ delivery: { mode: "queue", state: "sent" } });

      await f.finishTurn(f.watched.id, "Fixed.");
      await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no final pass"); });
      expect(f.provider.input(watcherId).prompt).toContain("The watcher's own note started this turn automatically; it is not the user's own request.");
      await f.finishTurn(watcherId, "- The fix misses the empty input.");
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "finding", finding: "- The fix misses the empty input.", delivery: null });
      expect(f.provider.runs.has(f.watched.id)).toBe(false);
      expect(f.store.queuedMessages.list(f.watched.id)).toEqual([]);
    } finally {
      await f.close();
    }
  });

  it("leaves an automatic finding for a manual send when five watcher notes are already queued", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ delivery: "auto" });
      await f.startWatchedTurn();
      for (let index = 1; index <= 5; index += 1) {
        f.store.orchestration.queue.enqueue({
          conversationId: f.watched.id,
          itemId: randomUUID(),
          content: `Existing watcher note ${index}`,
          attachments: [],
          kind: "watcher-note",
          createdBy: "system",
          creationSource: "server",
          followsThreadSelection: true,
          attribution: {
            watcherNote: {
              linkId: randomUUID(),
              wakeId: randomUUID(),
              watcherConversationId: randomUUID(),
              preset: "reviewer",
              watcherLabel: `Watcher ${index}`,
              delivery: "queue",
              automatic: true,
            },
          },
          origin: "automatic",
        });
      }
      const watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "- The parser drops the last token.");
      expect(feed(f, link.id)[0]).toMatchObject({
        outcome: "finding",
        delivery: { mode: "queue", state: "failed", detail: expect.stringContaining("five queued watcher notes") },
      });
      expect(f.store.watcherLinks.get(link.id)!.status).toBe("watching");
    } finally {
      await f.close();
    }
  });

  it("queues an automatic finding independently of user queue messages without taking user queue slots", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ delivery: "auto" });
      await f.startWatchedTurn();
      const enqueue = (content: string) => f.queue.handler(null as unknown as WebSocket, {
        type: "message.queue.enqueue", requestId: randomUUID(),
        payload: { conversationId: f.watched.id, id: randomUUID(), content, attachments: [] },
      } as ClientCommand);
      for (const content of ["One", "Two", "Three"]) await enqueue(content);
      const watcherId = await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "- The parser drops the last token.");
      await vi.waitFor(() => {
        expect(feed(f, link.id)[0]).toMatchObject({
          outcome: "finding",
          delivery: { mode: "queue", state: "queued" },
        });
      });
      await enqueue("Four");
      const queued = f.store.queuedMessages.list(f.watched.id);
      expect(queued).toHaveLength(5);
      expect(queued.filter((entry) => !entry.watcherNote).map(({ content }) => content))
        .toEqual(["One", "Two", "Three", "Four"]);
      expect(queued.filter((entry) => entry.watcherNote).map(({ content }) => content))
        .toEqual(["- The parser drops the last token."]);
    } finally {
      await f.close();
    }
  });

  it("reviews the watched chat's last turn again from its start without spending a check", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      const watcherId = link.watcherConversationId;
      await expect(f.command("watcher.review", { linkId: link.id })).rejects.toThrow("no turn to review");
      const watchedTurn = await f.startWatchedTurn();
      await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "SILENT");
      await f.finishTurn(f.watched.id, "Done.");
      await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no final pass"); });
      await f.finishTurn(watcherId, "SILENT");
      const before = f.store.watcherLinks.get(link.id)!;

      await f.command("watcher.review", { linkId: link.id });
      await f.advance(1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no review"); });
      const review = f.provider.input(watcherId);
      expect(review.prompt).toContain("# Check 3 for \"Fix the parser\"");
      expect(review.prompt).toContain("## Brief — quoted evidence\n> Fix the parser bug.");
      expect(review.prompt).toContain("Read src/parser.ts");
      expect(f.store.watcherLinks.wakeForTurn(review.turnId)).toMatchObject({ trigger: "initial", watchedTurnId: watchedTurn.id });
      await expect(f.command("watcher.review", { linkId: link.id })).rejects.toThrow("already checking");
      await f.finishTurn(watcherId, "SILENT");
      const after = f.store.watcherLinks.get(link.id)!;
      expect(after.counters.wakesThisTurn).toBe(before.counters.wakesThisTurn);
      expect(after.counters.wakeAllowance).toBe(before.counters.wakeAllowance);
      expect(after.cursor.activityAt).not.toBeNull();

      await f.command("watcher.pause", { linkId: link.id });
      await expect(f.command("watcher.review", { linkId: link.id })).rejects.toThrow("Resume the watcher");
      await f.command("watcher.detach", { linkId: link.id });
      await expect(f.command("watcher.review", { linkId: link.id })).rejects.toThrow("no longer attached");
    } finally {
      await f.close();
    }
  });

  it("quotes an ended turn's changes when reviewing it, without calling it a final check", async () => {
    const turnDiff = vi.fn(async (_turnId: string) => ({
      patchState: "available" as const,
      truncated: false,
      patch: "diff --git a/src/parser.ts b/src/parser.ts\n--- a/src/parser.ts\n+++ b/src/parser.ts\n@@ -40,1 +40,1 @@\n-  return tokens.slice(0, -1);\n+  return tokens;\n",
      files: [{ path: "src/parser.ts", status: "M", insertions: 1, deletions: 1, untracked: false, staged: false, unstaged: true, indexStatus: " ", worktreeStatus: "M" }],
    }));
    const f = await createWatcherFixture({ turnDiff });
    try {
      const link = await f.attach();
      const watcherId = link.watcherConversationId;
      const watchedTurn = await f.startWatchedTurn();
      await f.command("watcher.review", { linkId: link.id });
      await f.advance(1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no review"); });
      expect(f.provider.input(watcherId).prompt).not.toContain("## Changed files");
      await f.finishTurn(watcherId, "SILENT");
      expect(turnDiff).not.toHaveBeenCalled();

      await f.finishTurn(f.watched.id, "Done.");
      await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no final pass"); });
      await f.finishTurn(watcherId, "SILENT");

      await f.command("watcher.review", { linkId: link.id });
      await f.advance(1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no review"); });
      const review = f.provider.input(watcherId).prompt;
      expect(turnDiff).toHaveBeenLastCalledWith(watchedTurn.id);
      expect(review).toContain("## Changed files — quoted evidence (unified diff)\n> - M src/parser.ts (+1 −1)");
      expect(review).toContain("1 changed file with diffs");
      expect(review.split("\n\n")[0]).toContain("Main chat (Codex · gpt-test): turn completed");
      expect(review.split("\n\n")[0]).not.toContain("Final check for this turn");
      await f.finishTurn(watcherId, "SILENT");
    } finally {
      await f.close();
    }
  });

  it("defers a review asked while the watcher answers a question until that answer ends", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      const watcherId = link.watcherConversationId;
      const watchedTurn = await f.startWatchedTurn();
      const question = f.controller.queue({ conversationId: watcherId, content: "What changed so far?" });
      f.controller.start(question.turn.id);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("question not started"); });

      await f.command("watcher.review", { linkId: link.id });
      await f.advance(1);
      expect(f.provider.input(watcherId).turnId).toBe(question.turn.id);
      await f.finishTurn(watcherId, "Only the parser.");
      await f.advance(1);
      await vi.waitFor(() => { if (f.provider.input(watcherId).turnId === question.turn.id) throw new Error("no review"); });
      expect(f.store.watcherLinks.wakeForTurn(f.provider.input(watcherId).turnId))
        .toMatchObject({ trigger: "initial", watchedTurnId: watchedTurn.id });
      await f.finishTurn(watcherId, "SILENT");
    } finally {
      await f.close();
    }
  });

  it("reviews a running watched turn from its start and still makes that turn's final check", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      const watcherId = link.watcherConversationId;
      const watchedTurn = await f.startWatchedTurn();
      await wakeOnce(f, link.id);
      await f.finishTurn(watcherId, "SILENT");

      await f.command("watcher.review", { linkId: link.id });
      await f.advance(1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no review"); });
      const review = f.provider.input(watcherId);
      expect(review.prompt).toContain("· turn running ·");
      expect(review.prompt).toContain("Read src/parser.ts");
      expect(f.store.watcherLinks.wakeForTurn(review.turnId)).toMatchObject({ trigger: "initial", watchedTurnId: watchedTurn.id });
      await f.finishTurn(watcherId, "SILENT");
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({ status: "watching", finalPassTurnId: null });

      await f.finishTurn(f.watched.id, "Done.");
      await f.advance(WATCHER_SETTLE_DELAY_MS + 1);
      await vi.waitFor(() => { if (!f.provider.runs.has(watcherId)) throw new Error("no final pass"); });
      expect(f.store.watcherLinks.wakeForTurn(f.provider.input(watcherId).turnId)).toMatchObject({ trigger: "turn-end", watchedTurnId: watchedTurn.id });
      await f.finishTurn(watcherId, "SILENT");
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({ finalPassTurnId: watchedTurn.id });
    } finally {
      await f.close();
    }
  });

  it("keeps the role instruction in the prompt for a provider without a system-level field", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ modelSelection: watcherTestSelection("cursor") });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      const input = f.provider.input(watcherId);
      expect(input).not.toHaveProperty("systemInstruction");
      expect(input.prompt.split("[inertia-watcher]")).toHaveLength(2);
      expect(input.prompt).toContain("Your edits and anything needing approval are declined; there is no sandbox, so only read.");
      await f.finishTurn(watcherId, "SILENT");
    } finally {
      await f.close();
    }
  });

  it.each([
    ["an empty reply", null],
    ["a plan hand-off phrase", "Plan submitted for review."],
    ["a wrapped hand-off phrase", "**I've presented the plan above for approval.**"],
  ])("turns a plan the watcher handed off, with %s, into the finding", async (_label, reply) => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      f.provider.emit(watcherId, {
        type: "plan",
        explanation: "- bug: src/parser.ts drops the last token\n- risk: no test covers empty input",
        steps: [{ step: "bug: src/parser.ts drops the last token", status: "pending" }],
        handoff: true,
      });
      await f.finishTurn(watcherId, reply);
      expect(feed(f, link.id)[0]).toMatchObject({
        outcome: "finding",
        finding: "- bug: src/parser.ts drops the last token\n- risk: no test covers empty input",
      });
    } finally {
      await f.close();
    }
  });

  it("never swaps a short finding about a plan for the watcher's own checklist", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      f.provider.emit(watcherId, { type: "plan", explanation: null, steps: [{ step: "Read the migration", status: "completed" }] });
      await f.finishTurn(watcherId, "The main agent's plan skips review of the migration.");
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "finding", finding: "The main agent's plan skips review of the migration." });
    } finally {
      await f.close();
    }
  });

  it("records a check that answered nothing as failed and says so in the watcher chat", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      const turnId = f.provider.input(watcherId).turnId;
      f.provider.emit(watcherId, { type: "plan", explanation: "- nit: rename parse", steps: [] });
      await f.finishTurn(watcherId, null);
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "failed", finding: null });
      expect(f.store.conversationDetail(watcherId)!.activities).toContainEqual(expect.objectContaining({
        turnId, kind: "error", title: WATCHER_ANSWERED_NOTHING,
      }));
      expect(WATCHER_ANSWERED_NOTHING).toBe("The watcher answered nothing.");
    } finally {
      await f.close();
    }
  });

  it("keeps a real reply and a SILENT reply over a stored plan", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach();
      await f.startWatchedTurn();
      let watcherId = await wakeOnce(f, link.id);
      f.provider.emit(watcherId, { type: "plan", explanation: "- nit: rename parse", steps: [] });
      await f.finishTurn(watcherId, "- bug: the review plan skips src/lexer.ts");
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "finding", finding: "- bug: the review plan skips src/lexer.ts" });
      watcherId = await wakeOnce(f, link.id);
      f.provider.emit(watcherId, { type: "plan", explanation: "- nit: rename parse", steps: [] });
      await f.finishTurn(watcherId, "SILENT");
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "silent", finding: null });
    } finally {
      await f.close();
    }
  });

  it("runs a chat-access check like a normal chat: approval card, approval live phase, checkpoint and no fingerprint guard", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ readOnly: false, interactionMode: "build", accessMode: "supervised" });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      const input = f.provider.input(watcherId);
      expect(input).toMatchObject({ interactionMode: "build", access: "supervised" });
      expect(input).not.toHaveProperty("readOnlyProfile");
      expect(input.systemInstruction).toContain("You may use your tools as your mode and access allow");
      await vi.waitFor(() => { if (!f.checkpoints.includes(input.turnId)) throw new Error("no checkpoint"); });
      f.provider.emit(watcherId, { type: "approval", request: approval("approval-1", "file-change") });
      await f.flush();
      expect(f.events).toContainEqual(expect.objectContaining({ type: "agent.approval.requested" }));
      expect(f.provider.approvals).toEqual([]);
      await f.advance(1_000);
      expect(f.watcherEvents()).toContainEqual(expect.objectContaining({
        type: "watcher.live", linkId: link.id, phase: "approval", label: "Edit src/parser.ts",
      }));
      await f.command("agent.approval.respond", {
        conversationId: watcherId, runId: input.runId, turnId: input.turnId, requestId: "approval-1", decision: "approve",
      }).catch(() => undefined);
      await f.finishTurn(watcherId, "- risk: the parser change needs a test");
      expect(feed(f, link.id)[0]).toMatchObject({ outcome: "finding", guardState: "skipped", guardPaths: [] });
    } finally {
      await f.close();
    }
  });

  it("shows the question phase while a chat-access check waits for the person's answer", async () => {
    const f = await createWatcherFixture();
    try {
      const link = await f.attach({ readOnly: false, interactionMode: "build", accessMode: "supervised" });
      await f.startWatchedTurn();
      const watcherId = await wakeOnce(f, link.id);
      f.provider.emit(watcherId, {
        type: "input",
        request: {
          requestId: "input-1",
          questions: [{ id: "q", header: "Scope", question: "Which file should I review?", options: [], allowMultiple: false, isOther: false, isSecret: false }],
          autoResolutionMs: null,
        },
      });
      await f.flush();
      await f.advance(1_000);
      expect(f.events).toContainEqual(expect.objectContaining({ type: "agent.input.requested" }));
      expect(f.watcherEvents()).toContainEqual(expect.objectContaining({
        type: "watcher.live", linkId: link.id, phase: "question", label: "Which file should I review?",
      }));
      await f.finishTurn(watcherId, "SILENT");
      expect(f.store.watcherLinks.get(link.id)).toMatchObject({ status: "watching", readOnly: false });
    } finally {
      await f.close();
    }
  });
});
