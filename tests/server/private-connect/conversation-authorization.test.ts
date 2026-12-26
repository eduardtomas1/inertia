import { describe, expect, it } from "vitest";

import {
  authorizedConversation,
  listedForPrivateConnect,
  type PrivateConnectWatcherParent,
} from "../../../src/server/private-connect/conversation-authorization";
import type { AppSnapshot } from "../../../src/shared/contracts";
import type { PrivateConnectRuntimeAuthorization } from "../../../src/shared/private-connect/runtime-contract";
import type { PrivateConnectRuntimeGrant } from "../../../src/shared/private-connect/runtime-grants";

type Candidate = Parameters<typeof authorizedConversation>[1];

function subject(grants: PrivateConnectRuntimeGrant[]): PrivateConnectRuntimeAuthorization {
  return {
    deviceId: "09400fa3-32c0-4d8d-8d17-e8ea0a4f6937",
    sessionId: "7f0c11aa-9ee8-4e3c-8f8f-0907e31b389e",
    scopes: ["view"],
    projectIds: grants.map(({ projectId }) => projectId),
    grants,
    grantVersion: 1,
    expiresAt: "2030-01-02T00:00:00.000Z",
  };
}

function grant(projectId: string, conversationIds: string[]): PrivateConnectRuntimeGrant {
  return { projectId, conversationIds, includeFutureConversations: false, legacyProjectWide: false };
}

function listed(id: string, projectId = "project", archivedAt: string | null = null): Candidate {
  return { id, projectId, archivedAt, relationshipToParent: null };
}

function subagent(id: string, parentConversationId: string, projectId = "project"): Candidate {
  return { id, projectId, archivedAt: null, relationshipToParent: "subagent", parentConversationId };
}

function lookup(...conversations: Candidate[]): (conversationId: string) => Candidate | null {
  return (conversationId) => conversations.find(({ id }) => id === conversationId) ?? null;
}

function watcherOf(parent: PrivateConnectWatcherParent): () => PrivateConnectWatcherParent {
  return () => parent;
}

describe("authorizedConversation", () => {
  it("allows a listed conversation the grant covers", () => {
    expect(authorizedConversation(subject([grant("project", ["root"])]), listed("root"), undefined, lookup())).toBe(true);
  });

  it("refuses a listed conversation the grant does not cover", () => {
    expect(authorizedConversation(subject([grant("project", ["other"])]), listed("root"), undefined, lookup())).toBe(false);
  });

  it("refuses an archived conversation even when the grant names it", () => {
    const archived = listed("root", "project", "2030-01-01T00:00:00.000Z");
    expect(authorizedConversation(subject([grant("project", ["root"])]), archived, undefined, lookup())).toBe(false);
  });

  it("refuses a conversation in a project the device was not given", () => {
    const authorization = { ...subject([grant("project", ["root"])]), projectIds: ["elsewhere"] };
    expect(authorizedConversation(authorization, listed("root"), undefined, lookup())).toBe(false);
  });

  it("allows a subagent through its granted listed root", () => {
    const root = listed("root");
    const middle = subagent("middle", "root");
    const leaf = subagent("leaf", "middle");
    expect(authorizedConversation(subject([grant("project", ["root"])]), leaf, undefined, lookup(root, middle))).toBe(true);
  });

  it("allows a subagent the grant names directly", () => {
    const leaf = subagent("leaf", "root");
    expect(authorizedConversation(subject([grant("project", ["leaf"])]), leaf, undefined, lookup())).toBe(true);
  });

  it("refuses a subagent whose root lives in another project", () => {
    const root = listed("root", "elsewhere");
    const leaf = subagent("leaf", "root");
    const authorization = subject([grant("project", []), grant("elsewhere", ["root"])]);
    expect(authorizedConversation(authorization, leaf, undefined, lookup(root))).toBe(false);
  });

  it("refuses a subagent whose ancestry is archived, missing or circular", () => {
    const authorization = subject([grant("project", ["root"])]);
    const archivedMiddle = { ...subagent("middle", "root"), archivedAt: "2030-01-01T00:00:00.000Z" };
    expect(authorizedConversation(authorization, subagent("leaf", "middle"), undefined, lookup(listed("root"), archivedMiddle))).toBe(false);
    expect(authorizedConversation(authorization, subagent("leaf", "gone"), undefined, lookup())).toBe(false);
    const first = subagent("first", "second");
    const second = subagent("second", "first");
    expect(authorizedConversation(authorization, first, undefined, lookup(first, second))).toBe(false);
  });

  it("refuses a hidden watcher even when the grant names it", () => {
    const hidden = watcherOf({ watchedConversationId: "root", privateConnect: "hidden" });
    expect(authorizedConversation(subject([grant("project", ["watcher", "root"])]), listed("watcher"), hidden, lookup(listed("root")))).toBe(false);
  });

  it("allows an inheriting watcher through the conversation it watches", () => {
    const authorization = subject([grant("project", ["root"])]);
    const inheriting = (watchedConversationId: string | null) =>
      watcherOf({ watchedConversationId, privateConnect: "inherit" });
    expect(authorizedConversation(authorization, listed("watcher"), inheriting("root"), lookup(listed("root")))).toBe(true);
    expect(authorizedConversation(authorization, listed("watcher"), inheriting(null), lookup(listed("root")))).toBe(false);
    expect(authorizedConversation(authorization, listed("watcher"), inheriting("root"), lookup(listed("root", "elsewhere")))).toBe(false);
  });
});

describe("listedForPrivateConnect", () => {
  const conversation = (candidate: Candidate) => candidate as AppSnapshot["conversations"][number];

  it("lists ordinary conversations and subagents the grant names", () => {
    const authorization = subject([grant("project", ["named"])]);
    expect(listedForPrivateConnect(authorization, conversation(listed("root")))).toBe(true);
    expect(listedForPrivateConnect(authorization, conversation(subagent("named", "root")))).toBe(true);
    expect(listedForPrivateConnect(authorization, conversation(subagent("unnamed", "root")))).toBe(false);
  });
});
