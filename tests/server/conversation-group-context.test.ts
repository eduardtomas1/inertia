import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import { GroupContextRefusal } from "../../src/server/persistence/conversation-group-context-repository";
import { CONVERSATION_GROUP_CONTEXT_SCHEMA_VERSION } from "../../src/server/persistence/migrations/conversation-group-context";
import { migrateRuntimeDatabase } from "../../src/server/persistence/migrations/runtime-catalog";
import { createConversationGroupCommandHandler } from "../../src/server/runtime/commands/conversation-group-commands";
import { agentVisibleConversationGroup, groupConversationForAgent } from "../../src/server/runtime/conversation-group-tool";
import { RuntimeRequestError } from "../../src/server/runtime-errors";
import { backendEndpointIdentity } from "../../src/shared/backend-endpoint-identity";
import { modelSelectionForBackendProfile, persistedModelBackendProfileSchema } from "../../src/shared/backend-profile-settings";
import { clientCommandSchema, type ServerEvent } from "../../src/shared/contracts";
import { parseServerEvent } from "../../src/shared/contracts/server-event-schema";
import { GROUP_ASSIGNMENT_BATCH, GROUP_CONTEXT_MEMBERS_MAX, GROUP_DRAFT_LIMIT, groupContextIdentity, validGroupBranch, validGroupPullRequest } from "../../src/shared/conversation-group-context";
import type { GroupContextDraft, GroupContextSave } from "../../src/shared/conversation-group-context-schemas";
import { MAX_CHAT_MESSAGE_CHARS } from "../../src/shared/diff-review";
import { serializeRuntimeClientCommand } from "../../src/shared/runtime-websocket";

const group = { id: "launch", name: "Launch" };
const other = { id: "notes", name: "Launch" };
const link = "https://github.com/acme/studio/pull/42";
const stores = new Set<RuntimeStore>();
const directories: string[] = [];

afterEach(() => {
  for (const store of stores) store.close();
  stores.clear();
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});

function directory(): string {
  const path = mkdtempSync(join(tmpdir(), "inertia-group-notes-"));
  directories.push(path);
  return path;
}

function fixture() {
  const home = directory();
  const open = () => {
    const store = new RuntimeStore(join(home, "inertia.sqlite"), home, { recoverInterruptedRuns: false });
    stores.add(store);
    return store;
  };
  const store = open();
  const chat = (name: string) => {
    const path = join(home, name);
    mkdirSync(path);
    const project = store.createProject(name, path);
    const created = store.createConversation(project.id, "Private title " + name);
    store.conversationGroups.set({ conversationId: created.id, group });
    return store.conversation(created.id);
  };
  const first = chat("Studio");
  const second = chat("Docs");
  const groups = store.conversationGroups;
  const context = groups.context;
  const anchor = { groupId: group.id, conversationId: first.id, projectId: first.projectId };
  const assignment = { conversationId: first.id, projectId: first.projectId, owner: "Morgan", branch: "studio/preview", pullRequestUrl: link };
  const save: GroupContextSave = {
    ...anchor, expectedRevision: context.get(anchor).revision, brief: "Polish the launch", decisions: "Keep it local\nShip on Monday",
    changes: [assignment],
  };
  const draft = (expectedRevision: string): GroupContextDraft => ({
    ...anchor, expectedRevision, target: groupContextIdentity(second), confirmedDestination: true,
    selection: {
      brief: false, decisions: true,
      members: [{ conversationId: first.id, projectId: first.projectId, fields: ["owner", "pullRequestUrl"] }],
    },
  });
  return { store, open, first, second, groups, context, anchor, assignment, save, draft };
}

describe("conversation group context", () => {
  it("backfills existing groups exactly once at 140, without seeding notes from chat details", () => {
    const path = join(directory(), "upgrade.sqlite");
    copyFileSync(resolve("tests/fixtures/database/v0.0.6.sqlite"), path);
    const db = new Database(path);
    try {
      db.pragma("foreign_keys = ON");
      migrateRuntimeDatabase(db, CONVERSATION_GROUP_CONTEXT_SCHEMA_VERSION - 1);
      db.exec("UPDATE conversations SET group_id = 'first', group_name = 'Launch', group_order = rowid");
      migrateRuntimeDatabase(db, CONVERSATION_GROUP_CONTEXT_SCHEMA_VERSION);
      expect(db.prepare("SELECT group_id, brief, decisions FROM conversation_group_contexts").all())
        .toEqual([{ group_id: "first", brief: "", decisions: "" }]);
      expect(db.prepare("SELECT * FROM conversation_group_assignments").all()).toEqual([]);
      expect(() => db.prepare("UPDATE conversation_group_contexts SET brief = ?").run("x".repeat(8001))).toThrow(/CHECK/u);
      expect(db.pragma("foreign_key_check")).toEqual([]);
      db.exec("UPDATE conversations SET group_id = NULL, group_name = NULL, group_order = NULL");
      expect(db.prepare("SELECT * FROM conversation_group_contexts").all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("persists only explicit notes and assignments through restart, reorder and rename without projecting them into snapshots or tools", () => {
    const { store, open, first, second, groups, context, anchor, save, assignment } = fixture();
    store.createMessage(first.id, "Private message");
    const saved = context.save(save);
    expect(saved).toMatchObject({ brief: save.brief, decisions: save.decisions, members: [assignment, { owner: "", branch: "", pullRequestUrl: "" }] });
    expect(JSON.stringify(saved)).not.toMatch(/Private message|Private title|workspace|providerSessionId/u);
    expect(JSON.stringify(store.shellSnapshot())).not.toMatch(/Polish the launch|Keep it local|Morgan/u);
    expect(store.exportRecoveryData()).not.toMatch(/Polish the launch|Keep it local|Morgan/u);
    expect(agentVisibleConversationGroup(store.conversation(first.id))).toEqual({ group });
    groups.step(second.id, -1, [first.id, second.id]);
    groups.rename(group.id, "Launch party");
    store.close();
    stores.delete(store);
    const restored = open().conversationGroups.context.get(anchor);
    expect(restored).toMatchObject({
      group: { id: group.id, name: "Launch party" }, brief: save.brief, decisions: save.decisions,
      members: [{ conversationId: second.id }, assignment],
    });
    expect(restored.revision).not.toBe(saved.revision);
  });

  it("does not copy assignments into a namesake, rejoined group, restored id or a newly created group", () => {
    const { groups, first, second, context, anchor, save } = fixture();
    const old = context.save(save);
    groups.set({ conversationId: first.id, group: other });
    expect(() => context.get(anchor)).toThrow(GroupContextRefusal);
    expect(context.get({ ...anchor, groupId: other.id })).toMatchObject({ brief: "", members: [{ owner: "" }] });
    groups.set({ conversationId: first.id, group });
    expect(context.get(anchor)).toMatchObject({ brief: save.brief, members: [{ conversationId: second.id }, { owner: "", branch: "", pullRequestUrl: "" }] });
    groups.dissolve(group.id);
    expect(() => context.get(anchor)).toThrow(GroupContextRefusal);
    groups.set({ conversationId: first.id, group });
    groups.set({ conversationId: second.id, group });
    expect(context.get(anchor)).toMatchObject({ brief: "", decisions: "", members: [{ owner: "" }, { owner: "" }] });
    expect(() => context.save({ ...save, expectedRevision: old.revision })).toThrow(GroupContextRefusal);
  });

  it("undoes removals, dissolves and namesake merges without exposing notes in the undo payload", () => {
    const { groups, store, first, second, context, anchor, save, assignment } = fixture();
    context.save(save);
    const removed = groups.set({ conversationId: first.id, group: null });
    expect(removed.previous?.contextUndoId).toBeTruthy();
    expect(JSON.stringify(removed)).not.toMatch(/Morgan|Polish the launch|Keep it local/u);
    groups.restore(removed.previous!, null);
    expect(context.get(anchor)).toMatchObject({ brief: save.brief, members: [assignment, {}] });
    store.archiveConversation(second.id, true);
    const ungrouped = groups.dissolve(group.id);
    expect(() => context.get(anchor)).toThrow(GroupContextRefusal);
    groups.restore(ungrouped.previous!, null);
    expect(context.get(anchor)).toMatchObject({ brief: save.brief, members: [assignment] });
    const namesake = store.createConversation(second.projectId, "Other launch");
    const target = { ...other, name: "Other release" };
    groups.set({ conversationId: namesake.id, group: target });
    const merged = groups.rename(group.id, target.name);
    expect(merged.current?.id).toBe(target.id);
    expect(context.get({ ...anchor, groupId: target.id })).toMatchObject({ brief: "", members: [{ owner: "" }, { owner: "" }] });
    groups.restore(merged.previous!, target.id);
    expect(context.get(anchor)).toMatchObject({ brief: save.brief, decisions: save.decisions, members: [assignment] });
  });

  it("keeps agent removals from destroying assignments or the last copy of a group brief", () => {
    const { groups, store, first, second, context, anchor, assignment, save } = fixture();
    context.save(save);
    expect(() => groupConversationForAgent(store, first, null)).toThrow(/sidebar/u);
    expect(groupConversationForAgent(store, second, null).changedConversationIds).toEqual([second.id]);
    const current = context.get(anchor);
    expect(current).toMatchObject({ brief: save.brief, members: [assignment] });
    const notes = context.save({ ...save, expectedRevision: current.revision, changes: [{ ...assignment, owner: "", branch: "", pullRequestUrl: "" }] });
    expect(() => groupConversationForAgent(store, first, null)).toThrow(/sidebar/u);
    expect(context.get(anchor)).toEqual(notes);
    context.save({ ...save, expectedRevision: notes.revision, brief: "", decisions: "", changes: [] });
    expect(groupConversationForAgent(store, first, null).changedConversationIds).toEqual([first.id]);
    expect(groups.find(group.id)).toBeNull();
  });

  it("keeps separate undo records through another edit and a held sidebar notice", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { groups, store, context, first, save, anchor, assignment } = fixture();
      context.save(save);
      const third = store.createConversation(first.projectId, "Another group");
      groups.set({ conversationId: third.id, group: other });
      const next = { groupId: other.id, conversationId: third.id, projectId: third.projectId };
      context.save({ ...save, ...next, expectedRevision: context.get(next).revision, brief: "Separate notes", changes: [] });
      const a = groups.dissolve(group.id);
      const b = groups.dissolve(other.id);
      vi.advanceTimersByTime(60_001);
      groups.restore(a.previous!, null);
      expect(context.get(anchor)).toMatchObject({ brief: save.brief, members: [assignment, {}] });
      groups.restore(b.previous!, null);
      expect(context.get(next).brief).toBe("Separate notes");
      const prior = vi.getTimerCount();
      groups.dissolve(group.id);
      expect(vi.getTimerCount()).toBeGreaterThan(prior);
      store.close();
      stores.delete(store);
      expect(vi.getTimerCount()).toBeLessThanOrEqual(prior);
    } finally {
      vi.useRealTimers();
    }
  });

  it("recovers bulk moves once and refuses expired, stale or repurposed undo identities", () => {
    const { groups, store, context, first, second, save, anchor, assignment } = fixture();
    context.save(save);
    const change = { kind: "group", group: other, anchor: null } as const;
    const result = store.conversationSelection.change([first.id, second.id], change, () => false);
    const restore = { ...result, change };
    const payload = { type: "conversation.selection.restore", requestId: randomUUID(), payload: restore };
    expect(clientCommandSchema.safeParse(payload).success).toBe(true);
    expect(result.contextUndoId).toBeTruthy();
    expect(JSON.stringify(result)).not.toMatch(/Morgan|Polish the launch/u);
    store.conversationSelection.restore(restore);
    expect(context.get(anchor)).toMatchObject({ brief: save.brief, members: [assignment, {}] });
    const moved = store.conversationSelection.change([first.id, second.id], change, () => false);
    expect(() => store.conversationSelection.restore(restore)).toThrow(/expired/u);
    expect(groups.find(group.id)).toBeNull();
    store.conversationSelection.restore({ ...moved, change, contextUndoId: undefined });
    expect(context.get(anchor)).toMatchObject({ brief: "", members: [{ owner: "" }, {}] });
    context.save({ ...save, expectedRevision: context.get(anchor).revision });
    const ungrouped = groups.dissolve(group.id);
    const replacement = store.createConversation(second.projectId, "Unrelated");
    groups.set({ conversationId: replacement.id, group });
    groups.restore(ungrouped.previous!, null);
    expect(context.get(anchor).brief).toBe("");
    expect(context.get(anchor).members.every(({ owner }) => !owner)).toBe(true);
    context.save({ ...save, expectedRevision: context.get(anchor).revision });
    vi.useFakeTimers();
    try {
      const expired = groups.dissolve(group.id);
      vi.advanceTimersByTime(5 * 60_000 + 1);
      expect(() => groups.restore(expired.previous!, null)).toThrow(/expired/u);
      expect(groups.find(group.id)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a newer save when undoing a member move, and never restores notes after a partial return", () => {
    const { groups, store, context, first, second, save, anchor } = fixture();
    context.save(save);
    const removed = groups.set({ conversationId: first.id, group: null });
    const remaining = { ...anchor, projectId: second.projectId, conversationId: second.id };
    context.save({ ...save, ...remaining, expectedRevision: context.get(remaining).revision, brief: "New goal", changes: [] });
    groups.restore(removed.previous!, null);
    expect(context.get(anchor)).toMatchObject({ brief: "New goal", members: [{ owner: "" }, {}] });
    const dissolved = groups.dissolve(group.id);
    store.deleteConversation(second.id);
    groups.restore(dissolved.previous!, null);
    expect(context.get(anchor).brief).toBe("");
  });

  it("excludes archived members and preserves their notes until membership ends", () => {
    const { store, first, second, context, save, anchor, draft } = fixture();
    const { revision } = context.save(save);
    store.archiveConversation(first.id, true);
    expect(() => context.get(anchor)).toThrow(GroupContextRefusal);
    expect(() => context.draft(draft(revision))).toThrow(GroupContextRefusal);
    const surviving = { groupId: group.id, projectId: second.projectId, conversationId: second.id };
    const current = context.get(surviving);
    expect(current.members).toHaveLength(1);
    context.save({ ...surviving, expectedRevision: current.revision, brief: "New goal", decisions: "", changes: [] });
    store.archiveConversation(first.id, false);
    expect(context.get(anchor)).toMatchObject({ brief: "New goal", members: [{ owner: "Morgan" }, {}] });
    store.removeProject(first.projectId);
    expect(context.get(surviving).members).toHaveLength(1);
    store.deleteConversation(second.id);
    expect(() => context.get(surviving)).toThrow(GroupContextRefusal);
    const replacement = store.createConversation(second.projectId, "Replacement");
    store.conversationGroups.set({ conversationId: replacement.id, group });
    expect(context.get({ ...surviving, conversationId: replacement.id }).brief).toBe("");
  });

  it("drops the last brief on a project cascade before a group ID is reused", () => {
    const { store, groups, context, first, second, save, anchor } = fixture();
    context.save(save);
    groups.set({ conversationId: second.id, group: null });
    store.removeProject(first.projectId);
    groups.set({ conversationId: second.id, group });
    const next = context.get({ ...anchor, conversationId: second.id, projectId: second.projectId });
    expect(next).toMatchObject({ brief: "", decisions: "", members: [{ owner: "" }] });
  });

  it("keeps the largest valid edit and field selection within the runtime frame limit", () => {
    const { anchor, save, draft } = fixture();
    const member = () => ({ conversationId: randomUUID(), projectId: randomUUID() });
    const changes = Array.from({ length: GROUP_ASSIGNMENT_BATCH }, () => ({
      ...member(), owner: "界".repeat(120), branch: "界".repeat(255),
      pullRequestUrl: "https://github.com/a/" + "b".repeat(254) + "/pull/2147483647",
    }));
    const command = (type: string, payload: unknown) => serializeRuntimeClientCommand(clientCommandSchema.parse({
      type: "conversation.group.context." + type, requestId: randomUUID(), payload,
    }));
    expect(() => command("save", { ...save, brief: "界".repeat(8000), decisions: "界".repeat(8000), changes })).not.toThrow();
    const members = Array.from({ length: GROUP_CONTEXT_MEMBERS_MAX }, () => ({
      ...member(), fields: ["owner", "branch", "pullRequestUrl"],
    }));
    const share = () => command("draft", { ...draft(save.expectedRevision), ...anchor, selection: { brief: true, decisions: true, members } });
    expect(share).not.toThrow();
    members.push({ ...member(), fields: ["owner"] });
    expect(share).toThrow();
  });

  it("rolls back forged assignments, rejects duplicate identities, and never overwrites newer notes", () => {
    const { context, anchor, assignment, second, save } = fixture();
    for (const invalid of [{ ...assignment, conversationId: second.id }, { ...assignment, conversationId: randomUUID() }, assignment]) {
      expect(() => context.save({ ...save, changes: [assignment, invalid] })).toThrow(GroupContextRefusal);
      expect(context.get(anchor)).toMatchObject({ revision: save.expectedRevision, brief: "", members: [{ owner: "" }, {}] });
    }
    const current = context.save(save);
    expect(() => context.save({ ...save, brief: "Stale edit" })).toThrow(/Reload/u);
    expect(context.get(anchor)).toEqual(current);
    const cleared = context.save({ ...save, expectedRevision: current.revision, brief: "", decisions: "",
      changes: [{ ...assignment, owner: "", branch: "", pullRequestUrl: "" }] });
    expect(cleared).toMatchObject({ brief: "", decisions: "", members: [{ owner: "", branch: "", pullRequestUrl: "" }, {}] });
  });

  it("builds only the confirmed selection, tied to the exact source, destination, backend and version", () => {
    const { context, store, first, second, save, draft } = fixture();
    const request = draft(context.save(save).revision);
    const result = context.draft(request);
    expect(result.text).toBe("Group notes (for reference)\n\nDecisions\nKeep it local\nShip on Monday\n\nOwner · Morgan\nPull request · " + link);
    expect(JSON.stringify(result)).not.toMatch(/Private title|studio\/preview|Polish the launch/u);
    expect(store.hasConversationMessages(second.id)).toBe(false);
    for (const target of [
      { ...request.target, projectId: first.projectId },
      { ...request.target, conversationId: randomUUID() },
      { ...request.target, harnessId: "another-harness" },
      { ...request.target, backendProfileId: "custom:other" },
      { ...request.target, backendConfigurationRevision: 42 },
    ]) expect(() => context.draft({ ...request, target })).toThrow(GroupContextRefusal);
    expect(() => context.draft({ ...request, selection: { ...request.selection,
      members: [{ conversationId: first.id, projectId: second.projectId, fields: ["owner"] }] } })).toThrow(GroupContextRefusal);
    store.updateConversation(second.id, { branch: "other/branch" });
    expect(() => context.draft(request)).toThrow(/Reload/u);
    expect(() => context.save({ ...save, expectedRevision: request.expectedRevision })).toThrow(/Reload/u);
  });

  it("shares only explicitly selected chat titles, and refuses a renamed source", () => {
    const { context, store, first, second, save, draft } = fixture();
    const revision = context.save({ ...save, changes: [...save.changes, {
      conversationId: second.id, projectId: second.projectId, owner: "Riley", branch: "", pullRequestUrl: "",
    }] }).revision;
    const request = draft(revision);
    const selection = { ...request.selection, includeTitles: true };
    const named = context.draft({ ...request, selection });
    expect(named.text).toContain("Chat · Private title Studio\nOwner · Morgan");
    expect(named.text).not.toContain("Private title Docs");
    const both = context.draft({ ...request, selection: { ...request.selection, members: [
      ...request.selection.members, { conversationId: second.id, projectId: second.projectId, fields: ["owner"] },
    ] } });
    expect(both.text).toContain("Chat 1\nOwner · Morgan");
    expect(both.text).toContain("Chat 2\nOwner · Riley");
    expect(both.text).not.toContain("Private title");
    store.updateConversation(first.id, { title: "Revised title" });
    expect(() => context.draft({ ...request, selection })).toThrow(GroupContextRefusal);
  });

  it("only responds to the requesting main window and requires strict, bounded input and output", async () => {
    const { store, anchor, assignment, save, draft, first } = fixture();
    const replies: ServerEvent[] = [];
    const broadcastSnapshot = vi.fn();
    const handler = createConversationGroupCommandHandler({ store, broadcastSnapshot, send: (_socket, event) => replies.push(parseServerEvent(event)) });
    const socket = {} as Parameters<typeof handler>[0];
    const command = (suffix: string, payload: unknown) => ({
      requestId: randomUUID(), type: "conversation.group.context." + suffix, payload,
    });
    await handler(socket, clientCommandSchema.parse(command("get", anchor)));
    await handler(socket, clientCommandSchema.parse(command("save", save)));
    const value = replies[1];
    if (value?.type !== "request.result" || value.result.kind !== "conversation.group.context") throw new Error("Missing brief");
    const plan = draft(value.result.revision);
    await handler(socket, clientCommandSchema.parse(command("draft", plan)));
    expect(replies[2]).toMatchObject({ result: { kind: "conversation.group.context.draft", target: plan.target } });
    for (const detached of [command("get", anchor), command("save", save), command("draft", plan)]) {
      await expect(handler(socket, clientCommandSchema.parse(detached),
        { kind: "detached-chat", conversationId: first.id, clientId: "detached" })).rejects.toThrow(RuntimeRequestError);
    }
    await expect(handler(socket, clientCommandSchema.parse(command("save", save)))).rejects.toThrow(/Reload/u);
    expect(replies).toHaveLength(3);
    expect(broadcastSnapshot).not.toHaveBeenCalled();
    for (const bad of [
      command("get", { ...anchor, projectId: "" }),
      command("save", { ...save, brief: "x".repeat(8001) }),
      command("save", { ...save, decisions: "a\0b" }),
      command("save", { ...save, changes: [{ ...assignment, owner: "two\nlines" }] }),
      command("save", { ...save, changes: [{ ...assignment, owner: "  " }] }),
      command("save", { ...save, changes: [{ ...assignment, pullRequestUrl: "https://github.com.evil/acme/studio/pull/42" }] }),
      command("draft", { ...plan, history: true }),
      command("draft", { ...plan, confirmedDestination: false }),
      command("draft", { ...plan, selection: { brief: false, decisions: false, members: [] } }),
    ]) expect(clientCommandSchema.safeParse(bad).success).toBe(false);
    expect(() => parseServerEvent({ ...value, result: { ...value.result, messages: [] } })).toThrow();
  });

  it("rechecks the selected account after credential rotation, disabling and removal", () => {
    const { store, context, second, save, anchor, draft } = fixture();
    const endpoint = "https://gateway.example.test/v1";
    const timestamp = new Date().toISOString();
    const profile = persistedModelBackendProfileSchema.parse({
      id: "custom:editorial", displayName: "Editorial", source: "custom", preset: "custom",
      protocol: "anthropic-messages", harnessId: "claude-agent-sdk", authenticationMode: "api-key",
      baseUrl: endpoint, endpointIdentity: backendEndpointIdentity(endpoint), allowInsecureLocalhost: false,
      enabled: true, configurationRevision: 7, credentialGeneration: "generation:initial",
      models: [{ id: "writer", displayName: "Writer", contextWindowTokens: null, reasoningOptions: [], capabilities: [] }],
      routing: { mode: "simple", primaryModelId: "writer" }, capabilityHints: [], createdAt: timestamp, updatedAt: timestamp,
    });
    store.saveModelBackendProfile(profile);
    const updated = store.updateConversation(second.id, { modelSelection: modelSelectionForBackendProfile(profile, "writer") });
    expect(() => context.save(save)).toThrow(/Reload/u);
    const saved = context.save({ ...save, expectedRevision: context.get(anchor).revision });
    const plan = { ...draft(saved.revision), target: groupContextIdentity(updated) };
    expect(context.draft(plan).target.backendProfileId).toBe(profile.id);
    expect(JSON.stringify(saved)).not.toMatch(/generation:initial|gateway\.example/u);
    store.saveModelBackendProfile({ ...profile, credentialGeneration: "generation:next" });
    expect(() => context.draft(plan)).toThrow(/Reload/u);
    store.saveModelBackendProfile({ ...profile, enabled: false });
    expect(() => context.draft({ ...plan, expectedRevision: context.get(anchor).revision })).toThrow(/account/u);
    store.deleteModelBackendProfile(profile.id);
    expect(() => context.draft({ ...plan, expectedRevision: context.get(anchor).revision })).toThrow(/account/u);
  });

  it("rejects selected fields without a saved value and enforces the composer limit", () => {
    expect(GROUP_DRAFT_LIMIT).toBe(MAX_CHAT_MESSAGE_CHARS);
    const { store, groups, context, first, second, save, anchor, draft } = fixture();
    const request = draft(context.save(save).revision);
    expect(() => context.draft({ ...request, selection: { ...request.selection,
      members: [{ conversationId: second.id, projectId: second.projectId, fields: ["owner"] }] } })).toThrow(GroupContextRefusal);
    const changes = Array.from({ length: 11 }, (_, i) => {
      const { id } = store.createConversation(first.projectId, "Chat " + i);
      groups.set({ conversationId: id, group });
      return { conversationId: id, projectId: first.projectId, owner: "a".repeat(120), branch: "b".repeat(255), pullRequestUrl: link };
    });
    const large = context.save({ ...save, expectedRevision: context.get(anchor).revision,
      brief: "x".repeat(8000), decisions: "y".repeat(8000), changes });
    expect(() => context.draft({ ...request, expectedRevision: large.revision, selection: {
      brief: true, decisions: true, members: changes.map(({ conversationId, projectId }) => ({
        conversationId, projectId, fields: ["owner", "branch", "pullRequestUrl"],
      })),
    } })).toThrow(/Select fewer/u);
  });
});

describe("assignment input", () => {
  it("accepts only canonical public GitHub PR links with positive integers and no extra components", () => {
    expect(validGroupPullRequest(link)).toBe(true);
    for (const invalid of [
      "http://github.com/acme/studio/pull/42", link + "/files", link + "?ref=main", link + "#readme", " " + link,
      "https://user@github.com/acme/studio/pull/42", "https://github.com:443/acme/studio/pull/42",
      "https://github.com/acme/../pull/42", "https://github.com/%2e/studio/pull/42",
      "https://github.com/acme/studio/pull/0", "https://github.com/acme/studio/pull/0004",
      "https://github.com/acme/studio/pull/2147483648", "https://github.com/acme/" + "a".repeat(252) + "/pull/1",
      "https://github.com/acme/studio/pull/9007199254740993", "javascript:alert(1)", link + "\n",
    ]) expect(validGroupPullRequest(invalid), invalid).toBe(false);
  });

  it("rejects unsafe branch names and treats an empty branch as clearing the assignment", () => {
    expect(validGroupBranch("")).toBe(true);
    expect(validGroupBranch("release/über-1")).toBe(true);
    for (const bad of ["-force", "..", "refs/heads/.secret", "a.lock/b", "one//two", "one two", "one[", "one\\two", "a\u202eb"]) {
      expect(validGroupBranch(bad), bad).toBe(false);
    }
  });
});
