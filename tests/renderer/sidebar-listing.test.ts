import { describe, expect, it } from "vitest";

import {
  createSidebarListingSelectors,
  delegatedAttentionByConversation,
  delegatedRequestsByConversation,
  runningSubagentsByConversation,
  sidebarHighlightedConversationId,
  withDelegatedAttention,
} from "../../src/renderer/src/utils/sidebarListing";
import { sidebarThreadViewMap } from "../../src/renderer/src/utils/sidebarModel";
import type { ConversationShell, WorkspaceRun } from "../../src/shared/contracts";
import { conversation } from "./composer-fixtures";

function shell(id: string, overrides: Partial<ConversationShell> = {}): ConversationShell {
  return { ...conversation(id), latestTurn: null, pendingApproval: false, pendingInput: false, ...overrides };
}

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const GRANDCHILD = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";
const ARCHIVED_AT = "2026-11-28T10:00:00.000Z";

const under = (parentConversationId: string) => ({ delegatedFrom: { parentConversationId } });

describe("sidebar listing", () => {
  it("highlights the nearest live listed ancestor of an open delegated child", () => {
    const conversations = [
      shell(PARENT),
      shell(CHILD, under(PARENT)),
      shell(GRANDCHILD, under(CHILD)),
      shell(OTHER, under("55555555-5555-4555-8555-555555555555")),
    ];
    expect(sidebarHighlightedConversationId(conversations, PARENT)).toBe(PARENT);
    expect(sidebarHighlightedConversationId(conversations, CHILD)).toBe(PARENT);
    expect(sidebarHighlightedConversationId(conversations, GRANDCHILD)).toBe(PARENT);
    expect(sidebarHighlightedConversationId(conversations, OTHER)).toBeNull();
    expect(sidebarHighlightedConversationId(conversations, null)).toBeNull();
    expect(sidebarHighlightedConversationId([shell(PARENT, { archivedAt: ARCHIVED_AT }), shell(CHILD, under(PARENT))], CHILD))
      .toBeNull();
  });

  it("counts running and waiting delegated children under their nearest live listed ancestor", () => {
    expect([...runningSubagentsByConversation([
      shell(PARENT),
      shell(CHILD, { ...under(PARENT), status: "running" }),
      shell(GRANDCHILD, { ...under(CHILD), status: "needs-input" }),
      shell(OTHER, { ...under(PARENT), status: "completed" }),
    ])]).toEqual([[PARENT, 2]]);
    expect(runningSubagentsByConversation([shell(PARENT, { status: "running" })]).size).toBe(0);
    expect(runningSubagentsByConversation([
      shell(PARENT, { archivedAt: ARCHIVED_AT }),
      shell(CHILD, { ...under(PARENT), status: "running" }),
    ]).size).toBe(0);
    expect(runningSubagentsByConversation([
      shell(PARENT),
      shell(CHILD, { ...under(PARENT), status: "running", archivedAt: ARCHIVED_AT }),
    ]).size).toBe(0);
    expect([...runningSubagentsByConversation([
      shell(PARENT),
      shell(GRANDCHILD, { ...under(CHILD), status: "running" }),
    ], [{ id: CHILD, delegatedFrom: { parentConversationId: PARENT }, archivedAt: ARCHIVED_AT }])]).toEqual([[PARENT, 1]]);
  });

  it("rolls up live child approvals and user-only questions, approvals first", () => {
    expect([...delegatedAttentionByConversation([
      shell(PARENT),
      shell(CHILD, under(PARENT)),
      shell(GRANDCHILD, { ...under(CHILD), pendingApproval: true }),
      shell(OTHER, { pendingApproval: true }),
    ])]).toEqual([[PARENT, "approval"]]);
    expect([...delegatedAttentionByConversation([
      shell(PARENT),
      shell(CHILD, { ...under(PARENT), pendingInput: true, pendingUserInput: true }),
    ])]).toEqual([[PARENT, "input"]]);
    expect([...delegatedAttentionByConversation([
      shell(PARENT),
      shell(CHILD, { ...under(PARENT), pendingInput: true, pendingUserInput: true }),
      shell(GRANDCHILD, { ...under(PARENT), pendingApproval: true }),
    ])]).toEqual([[PARENT, "approval"]]);
  });

  it("names the delegated children whose requests a listed chat is waiting on", () => {
    expect([...delegatedRequestsByConversation([
      shell(PARENT),
      shell(CHILD, { ...under(PARENT), pendingInput: true, pendingUserInput: true }),
      shell(GRANDCHILD, { ...under(CHILD), pendingApproval: true }),
      shell(OTHER, { pendingApproval: true }),
    ])]).toEqual([[PARENT, [CHILD, GRANDCHILD]]]);
    expect(delegatedRequestsByConversation([
      shell(PARENT),
      shell(CHILD, { ...under(PARENT), pendingInput: true }),
      shell(GRANDCHILD, { ...under(PARENT), pendingApproval: true, archivedAt: ARCHIVED_AT }),
    ]).size).toBe(0);
  });

  it("does not roll up questions the parent agent can answer, shells without the field, archived children or archived ancestors", () => {
    expect(delegatedAttentionByConversation([
      shell(PARENT),
      shell(CHILD, { ...under(PARENT), pendingInput: true }),
      shell(OTHER, { ...under(PARENT), pendingInput: true, pendingUserInput: false }),
      shell(GRANDCHILD, { ...under(PARENT), pendingApproval: true, archivedAt: ARCHIVED_AT }),
    ]).size).toBe(0);
    expect(delegatedAttentionByConversation([
      shell(PARENT, { archivedAt: ARCHIVED_AT }),
      shell(CHILD, { ...under(PARENT), pendingApproval: true }),
    ]).size).toBe(0);
  });

  it("surfaces a settled or dismissed parent the way its own attention would, keeping its own view intact", () => {
    const settled = shell(PARENT, { settledAt: ARCHIVED_AT });
    const dismissed = shell(OTHER);
    const run: WorkspaceRun = {
      id: "run", kind: "agent", projectId: dismissed.projectId, conversationId: OTHER, actionId: null, label: "Run",
      detail: null, status: "succeeded", attentionState: "dismissed", canStop: false, port: null,
      startedAt: ARCHIVED_AT, finishedAt: ARCHIVED_AT,
    };
    const views = sidebarThreadViewMap([settled, dismissed], null, [run]);
    expect(views.get(PARENT)).toMatchObject({ settled: true });
    expect(views.get(OTHER)).toMatchObject({ hidden: true });
    const rolled = withDelegatedAttention(views, new Map([[PARENT, "approval"], [OTHER, "input"]] as const));
    expect(rolled.get(PARENT)).toMatchObject({ status: "approval", needsAttention: true, settled: false, hidden: false, conversation: settled });
    expect(rolled.get(OTHER)).toMatchObject({ status: "input", needsAttention: true, settled: false, hidden: false, run });
    expect(views.get(PARENT)).toMatchObject({ status: "idle", needsAttention: false, settled: true });
    expect(withDelegatedAttention(views, new Map([[PARENT, "approval"]])).get(PARENT)).toBe(rolled.get(PARENT));
    expect(withDelegatedAttention(views, new Map())).toBe(views);
  });

  it("never downgrades a settled parent's own approval to a child's question", () => {
    const parent = shell(PARENT, { status: "needs-input", attentionKind: "approval", settledAt: ARCHIVED_AT });
    const views = sidebarThreadViewMap([parent], null);
    expect(views.get(PARENT)).toMatchObject({ status: "approval", settled: true });
    expect(withDelegatedAttention(views, new Map([[PARENT, "input"]] as const)).get(PARENT))
      .toMatchObject({ status: "approval", needsAttention: true, settled: false, hidden: false });
  });

  it("keeps the listed array and the attention map stable while only hidden children change", () => {
    const selectors = createSidebarListingSelectors<ConversationShell>();
    const parent = shell(PARENT);
    const plain = shell(OTHER);
    const child = shell(CHILD, { ...under(PARENT), pendingApproval: true });
    const listed = selectors.listed([parent, child, plain]);
    const attention = selectors.attention([parent, child, plain]);
    expect(listed).toEqual([parent, plain]);
    const renamedChild = { ...child, title: "Renamed child", updatedAt: "2026-11-29T12:00:00.000Z" };
    expect(selectors.listed([renamedChild, parent, plain])).toBe(listed);
    expect(selectors.attention([renamedChild, parent, plain])).toBe(attention);
    expect(selectors.attention([parent, { ...renamedChild, pendingApproval: false }, plain]).size).toBe(0);
    expect(selectors.listed([plain, parent])).not.toBe(listed);
  });
  it("keeps the subagent counts stable while a running child only updates, and splits waiting from working", () => {
    const selectors = createSidebarListingSelectors<ConversationShell>();
    const parent = shell(PARENT);
    const running = shell(CHILD, { ...under(PARENT), status: "running" });
    const first = selectors.subagents([parent, running]);
    expect([...first.pending]).toEqual([[PARENT, 1]]);
    expect([...first.working]).toEqual([[PARENT, 1]]);
    const updated = selectors.subagents([parent, { ...running, updatedAt: "2026-11-29T12:00:00.000Z" }]);
    expect(updated.pending).toBe(first.pending);
    expect(updated.working).toBe(first.working);
    const waiting = selectors.subagents([parent, { ...running, status: "needs-input" }]);
    expect([...waiting.pending]).toEqual([[PARENT, 1]]);
    expect(waiting.working.size).toBe(0);
  });

  it("walks through an archived intermediate child to reach the live root", () => {
    const archivedChild = { id: CHILD, delegatedFrom: { parentConversationId: PARENT }, archivedAt: ARCHIVED_AT };
    const live = [shell(PARENT), shell(GRANDCHILD, { ...under(CHILD), pendingApproval: true })];
    expect(sidebarHighlightedConversationId(live, GRANDCHILD, [archivedChild])).toBe(PARENT);
    expect(delegatedAttentionByConversation(live, [archivedChild])).toEqual(new Map([[PARENT, "approval"]]));
    const selectors = createSidebarListingSelectors<ConversationShell>();
    expect(selectors.attention(live, [archivedChild])).toEqual(new Map([[PARENT, "approval"]]));
    expect(sidebarHighlightedConversationId([shell(GRANDCHILD, under(CHILD))], GRANDCHILD, [archivedChild])).toBeNull();
    expect(sidebarHighlightedConversationId([shell(PARENT, { archivedAt: ARCHIVED_AT }), shell(GRANDCHILD, under(CHILD))],
      GRANDCHILD, [archivedChild])).toBeNull();
    expect(sidebarHighlightedConversationId([shell(PARENT), shell(CHILD, under(OTHER)), shell(GRANDCHILD, under(CHILD))],
      GRANDCHILD, [archivedChild])).toBeNull();
  });
});
