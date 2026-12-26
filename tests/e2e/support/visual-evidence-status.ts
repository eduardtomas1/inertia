import { expect, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import Database from "better-sqlite3";

import { RuntimeStore } from "../../../src/server/database";
import { queuedRouteIdentity } from "../../../src/server/persistence/queued-message-repository";
import type { AgentApprovalRequest } from "../../../src/shared/contracts";
import { publishCapturedWebSocketEvent } from "./browser-websocket-fixture";
import { statusItem, type StatusKind } from "./status-surface";
import { buildHas, composerInput } from "./visual-evidence";
import { activity, at, beginTurn, HOUR, MINUTE, SECOND, settleTurn, type VisualChat } from "./visual-evidence-fixture";

export const STATUS_SINCE = "0.0.97";

export const STATUS_TITLES = {
  limited: "Summarize the support backlog",
  missed: "Tidy the release notes",
  secret: "Connect the staging VMs",
} as const;

export const UNSUPPORTED_FILE = "wireframes.sketch";
export const SECOND_APPROVAL_ID = "visual-approval-request-second";

type DualState = Extract<StatusKind, "working" | "limit" | "secret" | "error" | "connection">;

const BEFORE_STATUS_SURFACE: Readonly<Record<DualState, string>> = {
  working: ".turn-working-state",
  limit: '.composer .limit-reset[role="group"]',
  secret: '.secret-request-card[data-secret-request-state="pending"]',
  error: ".composer .composer-limit-warning",
  connection: ".runtime-connection-banner",
};

interface StatusSeedInput {
  testDirectory: string;
  workspaceDirectory: string;
  conversations: Record<VisualChat, string>;
}

function openStore(input: StatusSeedInput): RuntimeStore {
  return new RuntimeStore(join(input.testDirectory, "data", "inertia.sqlite"), input.workspaceDirectory, {
    recoverInterruptedRuns: false,
  });
}

function pinTimes(testDirectory: string, entries: ReadonlyArray<readonly [string, number]>): void {
  const database = new Database(join(testDirectory, "data", "inertia.sqlite"));
  try {
    const update = database.prepare("UPDATE conversations SET created_at = ?, updated_at = ?, last_viewed_at = ? WHERE id = ?");
    database.transaction(() => {
      for (const [id, offset] of entries) update.run(at(offset + 10 * MINUTE), at(offset), at(offset), id);
    })();
  } finally {
    database.close();
  }
}

function stopAtUsageLimit(store: RuntimeStore, conversationId: string, id: string, prompt: string, requestedAt: number): string {
  const begun = beginTurn(store, { id, conversationId, prompt, requestedAt });
  activity(store, conversationId, begun.turn, requestedAt - 6 * SECOND, "tool", "Read docs/support/backlog.md");
  settleTurn(store, conversationId, begun, "The provider stopped this turn: the account reached its usage limit.", 20 * SECOND, "failed");
  store.limitResets.markUsageLimited(begun.turn.id);
  return begun.turn.id;
}

export function seedStatusHistory(input: StatusSeedInput): void {
  const store = openStore(input);
  const pinned: Array<readonly [string, number]> = [];
  try {
    const { projectId } = store.conversation(input.conversations.failed);
    const limited = store.createConversation(projectId, STATUS_TITLES.limited, { providerId: "codex", activate: false }).id;
    stopAtUsageLimit(store, limited, "status-limited", "Summarize the open support tickets by product area.", 40 * MINUTE);
    pinned.push([limited, 40 * MINUTE - 22 * SECOND]);

    const missed = store.createConversation(projectId, STATUS_TITLES.missed, { providerId: "codex", activate: false }).id;
    const missedTurn = stopAtUsageLimit(store, missed, "status-missed", "Group the release notes by surface and drop internal-only entries.", 5 * HOUR);
    const resetAt = at(2 * HOUR);
    store.limitResets.save({
      id: randomUUID(),
      conversationId: missed,
      failedTurnId: missedTurn,
      routeIdentity: queuedRouteIdentity(store.conversation(missed)),
      accountIdentity: "visual-evidence-account",
      resetsAt: resetAt,
      nextAttemptAt: resetAt,
      attempts: 0,
      state: "missed",
      error: null,
      turnId: null,
    });
    pinned.push([missed, 5 * HOUR - 22 * SECOND]);
    store.selectConversation(input.conversations.finished);
  } finally {
    store.close();
  }
  pinTimes(input.testDirectory, pinned);
}

export function seedStatusLive(input: StatusSeedInput): void {
  const store = openStore(input);
  let secret = "";
  try {
    const { projectId } = store.conversation(input.conversations.failed);
    secret = store.createConversation(projectId, STATUS_TITLES.secret, { providerId: "codex", activate: false }).id;
    const begun = beginTurn(store, {
      id: "status-secret",
      conversationId: secret,
      prompt: "Bring the staging VMs onto the tailnet and check they can reach the database.",
      requestedAt: 8 * MINUTE,
    });
    activity(store, secret, begun.turn, 8 * MINUTE - 6 * SECOND, "command", "tailscale status --json");
    store.createMessage(secret,
      "The VMs are not on the tailnet yet. Joining them needs an auth key, so I am asking for one privately.",
      "assistant", [], begun.turn.id, at(8 * MINUTE - 12 * SECOND));
    store.transcriptRepository.secretRequests.create({
      conversationId: secret,
      runId: begun.turn.runId,
      turnId: begun.turn.id,
      providerId: "codex",
      title: "Tailscale auth key",
      description: "Create a reusable, ephemeral key.\nAdmin console > Settings > Keys.",
      fileName: "tailscale-authkey",
      ttlHours: 24,
      createdAt: at(8 * MINUTE - 14 * SECOND),
    });
    store.updateAgentTurnLifecycle(begun.turn.id, { status: "waiting-for-input", updatedAt: at(8 * MINUTE - 14 * SECOND) });
    store.updateConversation(secret, { status: "needs-input", attentionKind: "input" });
    store.selectConversation(input.conversations.finished);
  } finally {
    store.close();
  }
  pinTimes(input.testDirectory, [[secret, 8 * MINUTE - 14 * SECOND]]);
}

export function statusState(page: Page, state: DualState): Locator {
  return buildHas(STATUS_SINCE) ? statusItem(page, state) : page.locator(BEFORE_STATUS_SURFACE[state]);
}

export function pendingApproval(page: Page): Locator {
  return page.locator('[data-agent-request-state="approval"]');
}

export function pendingQuestion(page: Page): Locator {
  return page.locator('[data-agent-request-state="question"]');
}

export function approvalDetails(approval: Locator): Locator {
  return approval.locator(buildHas(STATUS_SINCE) ? ".status-approval-details" : ".approval-row-details");
}

export async function setApprovalDetails(approval: Locator, open: boolean): Promise<void> {
  const details = approvalDetails(approval);
  if (await details.isVisible() !== open) {
    await approval.getByRole("button", { name: open ? "Show approval details" : "Hide approval details" }).click();
  }
  if (open) await expect(details).toBeVisible();
  else await expect(details).toBeHidden();
}

export async function publishSecondApproval(page: Page, request: AgentApprovalRequest): Promise<void> {
  await publishCapturedWebSocketEvent(page, {
    type: "agent.approval.requested",
    request: {
      ...request,
      id: SECOND_APPROVAL_ID,
      kind: "file-change",
      title: "Write the verification report",
      detail: "Creates reports/migration-verify.md with the row counts of both snapshots.",
      command: null,
      reason: "The supervised edit needs your approval before it is written.",
    },
  });
}

export async function dropUnsupportedFile(page: Page): Promise<void> {
  await page.locator(".composer").evaluate((element, name) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([1, 2, 3, 4])], name, { type: "" }));
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, UNSUPPORTED_FILE);
}

export async function reloadWithoutLiveRequests(page: Page): Promise<void> {
  await page.reload();
  await expect(composerInput()).toBeVisible();
}

export async function resolveSecondApproval(page: Page, request: AgentApprovalRequest): Promise<void> {
  await publishCapturedWebSocketEvent(page, {
    type: "agent.approval.resolved",
    conversationId: request.conversationId,
    runId: request.runId,
    turnId: request.turnId,
    requestId: SECOND_APPROVAL_ID,
    decision: "deny",
  });
  await expect(pendingApproval(page)).toHaveCount(1);
}

export async function clearComposerError(page: Page): Promise<void> {
  const error = statusState(page, "error");
  if (buildHas(STATUS_SINCE)) await error.getByRole("button", { name: "Dismiss" }).click();
  else await reloadWithoutLiveRequests(page);
  await expect(error).toHaveCount(0);
}
