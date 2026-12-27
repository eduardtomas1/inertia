import { describe, expect, it } from "vitest";

import type { AppSnapshot, ConversationShell } from "../../src/shared/contracts";
import { defaultSettings } from "../../src/shared/contracts";
import { WATCHER_PRESET_LABELS } from "../../src/shared/watcher-policy";
import { MAX_ACTIVE_WATCHERS as SHARED_MAX_ACTIVE_WATCHERS } from "../../src/shared/watcher";
import { projectStatusRollups } from "../../src/renderer/src/utils/profileStatus";
import {
  sidebarThreadView,
  type SidebarThreadStatus,
  type SidebarThreadView,
} from "../../src/renderer/src/utils/sidebarModel";
import { groupWorkThreads } from "../../src/renderer/src/utils/sidebarSections";
import { nestWatcherThreads } from "../../src/renderer/src/utils/watcherSidebar";
import { watcherClockTime, watcherDeliveryText } from "../../src/renderer/src/utils/watcherCopy";
import {
  indexWatcherLinks,
  MAX_ACTIVE_WATCHERS,
  WATCHER_PRESET_NAMES,
  watcherEventsText,
} from "../../src/renderer/src/utils/watcherLinks";
import { watcherAgentLabel } from "../../src/shared/watcher-agent-label";
import { applyWatcherLinkEvent } from "../../src/renderer/src/utils/runtimeSnapshotProjection";
import {
  OTHER_WATCHED_ID,
  WATCHED_ID,
  WATCHER_ID,
  link,
  project,
  shell,
} from "./watcher-fixtures";

const views = (ids: string[]) => ids.map((id) => sidebarThreadView(shell(id, `Chat ${id.slice(0, 4)}`), null));

describe("watcher nesting in the sidebar", () => {
  it("moves an attached watcher under the chat it watches", () => {
    const nested = nestWatcherThreads(views([WATCHED_ID, WATCHER_ID, OTHER_WATCHED_ID]), [link()]);
    expect(nested.threads.map(({ conversation }) => conversation.id)).toEqual([WATCHED_ID, OTHER_WATCHED_ID]);
    expect(nested.watchersByParent.get(WATCHED_ID)?.conversation.id).toBe(WATCHER_ID);
  });

  it("keeps detached watchers and watchers of unlisted chats at the top level", () => {
    const detached = link({ status: "detached", detachedReason: "user", watchedConversationId: null });
    const ordinary = nestWatcherThreads(views([WATCHED_ID, WATCHER_ID]), [detached]);
    expect(ordinary.threads).toHaveLength(2);
    expect(ordinary.topLevelWatchers.size).toBe(0);
    const filtered = nestWatcherThreads(views([WATCHER_ID]), [link()]);
    expect(filtered.threads.map(({ conversation }) => conversation.id)).toEqual([WATCHER_ID]);
    expect(filtered.watchersByParent.size).toBe(0);
    expect(filtered.topLevelWatchers.get(WATCHER_ID)?.id).toBe(link().id);
  });

  it("lists a watcher finishing a check at the top level while its chat is settled", () => {
    const parent = { ...sidebarThreadView(shell(WATCHED_ID, "Done chat"), null), settled: true };
    const watcher = { ...sidebarThreadView(shell(WATCHER_ID, "Watcher"), null), status: "working" as const };
    const working = nestWatcherThreads([parent, watcher], [link({ status: "waking" })]);
    expect(working.watchersByParent.size).toBe(0);
    expect(working.threads.map(({ conversation }) => conversation.id)).toEqual([WATCHED_ID, WATCHER_ID]);
    expect(working.topLevelWatchers.has(WATCHER_ID)).toBe(true);
    const idle = nestWatcherThreads([parent, { ...watcher, status: "idle" as const }], [link()]);
    expect(idle.watchersByParent.get(WATCHED_ID)?.conversation.id).toBe(WATCHER_ID);
  });

  describe("when a nested watcher needs you", () => {
    const NOW_MS = Date.parse("2026-10-19T12:00:00.000Z");
    const view = (id: string, status: SidebarThreadStatus, overrides: Partial<ConversationShell> = {}): SidebarThreadView => ({
      ...sidebarThreadView(shell(id, `Chat ${id.slice(0, 4)}`, overrides), null),
      status,
      needsAttention: ["approval", "input", "failed", "limited"].includes(status),
    });
    const seated = (parent: SidebarThreadView, watcher: SidebarThreadView) => {
      const nested = nestWatcherThreads([parent, watcher], [link()]);
      return {
        nested: nested.watchersByParent.has(WATCHED_ID),
        sections: Object.fromEntries(groupWorkThreads(nested.threads, NOW_MS)
          .filter(({ threads }) => threads.length > 0)
          .map(({ id, threads }) => [id, threads.map(({ conversation }) => conversation.id)])),
        chip: projectStatusRollups(nested.threads, NOW_MS).get(project.id),
      };
    };
    const NOTHING = { approval: 0, input: 0, failed: 0, working: 0, unread: 0 };

    it("seats its chat in Needs you and counts the pair once on the profile chip", () => {
      expect(seated(view(WATCHED_ID, "idle"), view(WATCHER_ID, "approval"))).toEqual({
        nested: true,
        sections: { "needs-you": [WATCHED_ID] },
        chip: { ...NOTHING, approval: 1 },
      });
      expect(seated(view(WATCHED_ID, "working"), view(WATCHER_ID, "input"))).toMatchObject({
        sections: { "needs-you": [WATCHED_ID] },
        chip: { ...NOTHING, input: 1 },
      });
    });

    it("keeps the chat's own signal when that is the more urgent one", () => {
      expect(seated(view(WATCHED_ID, "approval"), view(WATCHER_ID, "failed")).chip).toEqual({ ...NOTHING, approval: 1 });
    });

    it("leaves the chat where it is while the watcher only works", () => {
      expect(seated(view(WATCHED_ID, "idle"), view(WATCHER_ID, "working"))).toEqual({
        nested: true,
        sections: { idle: [WATCHED_ID] },
        chip: undefined,
      });
      const unread = { ...view(WATCHED_ID, "completed"), unread: true };
      expect(seated(unread, view(WATCHER_ID, "working")).sections).toEqual({ "needs-you": [WATCHED_ID] });
    });

    it("brings a snoozed chat back with it and stands on its own under a settled chat", () => {
      expect(seated(view(WATCHED_ID, "idle", { snoozedUntil: "2026-10-20T12:00:00.000Z" }), view(WATCHER_ID, "approval"))).toMatchObject({
        nested: true,
        sections: { "needs-you": [WATCHED_ID] },
        chip: { ...NOTHING, approval: 1 },
      });
      expect(seated(view(WATCHED_ID, "idle", { settledAt: "2026-10-19T09:00:00.000Z" }), view(WATCHER_ID, "approval"))).toEqual({
        nested: false,
        sections: { "needs-you": [WATCHER_ID], done: [WATCHED_ID] },
        chip: { ...NOTHING, approval: 1 },
      });
    });

    it("keeps one raised view while neither chat changes", () => {
      const parent = view(WATCHED_ID, "idle");
      const watcher = view(WATCHER_ID, "approval");
      const first = nestWatcherThreads([parent, watcher], [link()]).threads[0];
      expect(first).not.toBe(parent);
      expect(nestWatcherThreads([parent, watcher], [link()]).threads[0]).toBe(first);
    });
  });

  it("returns the threads unchanged without links", () => {
    const listed = views([WATCHED_ID, WATCHER_ID]);
    expect(nestWatcherThreads(listed, undefined).threads).toEqual(listed);
  });
});

describe("watcher lookups", () => {
  it("indexes attached links by watched and watcher chat, ignoring detached ones", () => {
    const index = indexWatcherLinks([link(), link({
      id: "77777777-7777-4777-8777-777777777777",
      watcherConversationId: "88888888-8888-4888-8888-888888888888",
      watchedConversationId: null,
      status: "detached",
      detachedReason: "watched-deleted",
    })]);
    expect(index.byWatched.get(WATCHED_ID)?.id).toBe(link().id);
    expect(index.byWatcher.has(WATCHER_ID)).toBe(true);
    expect(index.activeCount).toBe(1);
  });

  it("keeps the renderer preset names and watcher limit equal to the shared ones", () => {
    expect(WATCHER_PRESET_NAMES).toEqual(WATCHER_PRESET_LABELS);
    expect(MAX_ACTIVE_WATCHERS).toBe(SHARED_MAX_ACTIVE_WATCHERS);
  });

  it("names the watcher's agent the way forwarded notes do", () => {
    expect(watcherAgentLabel(shell(WATCHER_ID, "Watcher"), { codex: "Team Codex" })).toBe("Team Codex · fixture-model");
    const providerDefault = shell(WATCHER_ID, "Watcher");
    expect(watcherAgentLabel(
      { ...providerDefault, modelSelection: { ...providerDefault.modelSelection, modelId: "provider-default" } },
      { codex: "Team Codex" },
    )).toBe("Team Codex");
    expect(watcherEventsText(1)).toBe("1 event");
    expect(watcherEventsText(9)).toBe("9 events");
  });
});

describe("watcher link events", () => {
  const snapshot = (): AppSnapshot => ({
    projects: [project],
    conversations: [],
    runs: [],
    providers: [],
    settings: defaultSettings,
    activeProjectId: project.id,
    activeConversationId: null,
  });

  it("adds, replaces and removes links without touching unchanged state", () => {
    const added = applyWatcherLinkEvent(snapshot(), { type: "watcher.link.updated", link: link() });
    expect(added.watchers).toEqual([link()]);
    expect(applyWatcherLinkEvent(added, { type: "watcher.link.updated", link: link() })).toBe(added);
    const paused = applyWatcherLinkEvent(added, {
      type: "watcher.link.updated",
      link: link({ status: "paused", pauseReason: "user" }),
    });
    expect(paused.watchers?.[0]?.status).toBe("paused");
    const removed = applyWatcherLinkEvent(paused, { type: "watcher.link.removed", linkId: link().id });
    expect(removed.watchers).toEqual([]);
    expect(applyWatcherLinkEvent(removed, { type: "watcher.link.removed", linkId: link().id })).toBe(removed);
  });
});

describe("delivery status line", () => {
  const at = "2026-10-19T10:34:00.000Z";
  const time = watcherClockTime(at);

  it("builds one line from state, mode and time when the runtime adds no detail", () => {
    expect(watcherDeliveryText({ mode: "queue", state: "queued", detail: null, at }, true))
      .toBe("Queued · sends after the current turn");
    expect(watcherDeliveryText({ mode: "queue", state: "queued", detail: null, at }, false))
      .toBe("Queued · sends when the main chat is free");
    expect(watcherDeliveryText({ mode: "queue", state: "sent", detail: null, at }, false))
      .toBe(`Sent ${time} · started the main chat's next turn`);
    expect(watcherDeliveryText({ mode: "steer", state: "sent", detail: null, at }, true))
      .toBe(`Sent ${time} · into the running turn`);
    expect(watcherDeliveryText({ mode: null, state: "dismissed", detail: null, at }, false)).toBe("Dismissed");
  });

  it("uses a detail only when it explains a fallback, a later dispatch or a failure", () => {
    expect(watcherDeliveryText({ mode: "queue", state: "queued", detail: "The turn ended before the note arrived.", at }, true))
      .toBe("Queued · the turn ended before the note arrived");
    expect(watcherDeliveryText({ mode: "queue", state: "sent", detail: "after the turn ended", at }, false))
      .toBe(`Sent ${time} · after the turn ended`);
    expect(watcherDeliveryText({ mode: "queue", state: "failed", detail: "The main chat was deleted.", at }, false))
      .toBe("Not sent · the main chat was deleted");
  });

  it("says when the watcher sent a finding on its own", () => {
    expect(watcherDeliveryText({ mode: "queue", state: "sent", detail: null, at, automatic: true }, false))
      .toBe(`Sent ${time} · automatically · started the main chat's next turn`);
    expect(watcherDeliveryText({ mode: "queue", state: "queued", detail: null, at, automatic: true }, true))
      .toBe("Queued · automatically · sends after the current turn");
    expect(watcherDeliveryText({ mode: "queue", state: "failed", detail: "The queue is full.", at, automatic: true }, false))
      .toBe("Not sent · the queue is full");
  });

  it("never repeats the line when a detail restates the state", () => {
    const queued = watcherDeliveryText({ mode: "queue", state: "queued", detail: "Queued · sends after the current turn", at }, true);
    expect(queued).toBe("Queued · sends after the current turn");
    const sent = watcherDeliveryText({ mode: "queue", state: "sent", detail: "Queued · sends after the current turn", at }, true);
    expect(sent).toBe(`Sent ${time} · started the main chat's next turn`);
    expect(sent.match(/Queued/gu)).toBeNull();
  });
});
