import { describe, expect, it } from "vitest";

import {
  delegatedApprovalConversationIds,
  sidebarHighlightedConversationId,
  withDelegatedApprovals,
} from "../../src/renderer/src/utils/sidebarListing";
import { sidebarThreadViewMap } from "../../src/renderer/src/utils/sidebarModel";
import type { ConversationShell } from "../../src/shared/contracts";
import { conversation } from "./composer-fixtures";

function shell(id: string, overrides: Partial<ConversationShell> = {}): ConversationShell {
  return { ...conversation(id), latestTurn: null, pendingApproval: false, pendingInput: false, ...overrides };
}

const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";
const GRANDCHILD = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";

describe("sidebar listing", () => {
  it("highlights the nearest listed ancestor of an open delegated child", () => {
    const conversations = [
      shell(PARENT),
      shell(CHILD, { delegatedFrom: { parentConversationId: PARENT } }),
      shell(GRANDCHILD, { delegatedFrom: { parentConversationId: CHILD } }),
      shell(OTHER, { delegatedFrom: { parentConversationId: "55555555-5555-4555-8555-555555555555" } }),
    ];
    expect(sidebarHighlightedConversationId(conversations, PARENT)).toBe(PARENT);
    expect(sidebarHighlightedConversationId(conversations, CHILD)).toBe(PARENT);
    expect(sidebarHighlightedConversationId(conversations, GRANDCHILD)).toBe(PARENT);
    expect(sidebarHighlightedConversationId(conversations, OTHER)).toBeNull();
    expect(sidebarHighlightedConversationId(conversations, null)).toBeNull();
  });

  it("rolls a live child approval up to its listed ancestor, but not questions, archived children or listed chats", () => {
    const conversations = [
      shell(PARENT),
      shell(CHILD, { delegatedFrom: { parentConversationId: PARENT } }),
      shell(GRANDCHILD, { delegatedFrom: { parentConversationId: CHILD }, pendingApproval: true }),
      shell(OTHER, { pendingApproval: true }),
    ];
    expect([...delegatedApprovalConversationIds(conversations)]).toEqual([PARENT]);
    expect(delegatedApprovalConversationIds([
      shell(PARENT),
      shell(CHILD, { delegatedFrom: { parentConversationId: PARENT }, pendingInput: true }),
      shell(GRANDCHILD, { delegatedFrom: { parentConversationId: PARENT }, pendingApproval: true, archivedAt: conversation(PARENT).createdAt }),
    ]).size).toBe(0);
  });

  it("presents a rolled-up approval as the parent's attention while keeping its own view intact", () => {
    const parent = shell(PARENT);
    const views = sidebarThreadViewMap([parent], null);
    const flagged = new Set([PARENT]);
    const rolled = withDelegatedApprovals(views, flagged);
    expect(rolled.get(PARENT)).toMatchObject({ status: "approval", needsAttention: true, conversation: parent });
    expect(views.get(PARENT)).toMatchObject({ status: "idle", needsAttention: false });
    expect(withDelegatedApprovals(views, flagged).get(PARENT)).toBe(rolled.get(PARENT));
    expect(withDelegatedApprovals(views, new Set())).toBe(views);
  });
});
