import { describe, expect, it, vi } from "vitest";

import { whatsNewOffers, type WhatsNewOffer } from "../../src/renderer/src/components/whats-new/actions";
import type { AppSnapshot, ConversationShell, Project } from "../../src/shared/contracts";
import type { WatcherLinkView } from "../../src/shared/watcher";
import { MAX_PROJECT_PROFILES, type ProjectProfile } from "../../src/shared/project-profiles";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const HOW_TO_GROUP = "To start a group, right-click a chat in the sidebar and choose Add to group, then New group.";

function chat(overrides: Partial<ConversationShell> = {}): ConversationShell {
  return { id: "open", title: "Fix the login redirect", archivedAt: null, settledAt: null, ...overrides } as ConversationShell;
}

function offers(snapshot: Partial<AppSnapshot> | null, online = true): Record<string, WhatsNewOffer> {
  return whatsNewOffers({
    snapshot: snapshot && { conversations: [], projects: [], activeConversationId: null, ...snapshot } as AppSnapshot,
    online,
    onOpenSettings: vi.fn(),
  }, NOW);
}

function groupOffer(open: ConversationShell, others: ConversationShell[] = []): WhatsNewOffer {
  return offers({ conversations: [...others, open], activeConversationId: open.id })["create-group"]!;
}

describe("What’s new actions", () => {
  it("offers a group for the open chat by name", () => {
    expect(groupOffer(chat(), [chat({ id: "other", title: "Other chat" })])).toEqual({
      label: "Start a group with “Fix the login redirect”",
      run: expect.any(Function),
    });
  });

  it.each([
    ["is already in a group", chat({ group: { id: "g", name: "Launch", order: 1 } })],
    ["is settled", chat({ settledAt: "2026-12-25T10:00:00.000Z" })],
    ["is archived", chat({ archivedAt: "2026-12-25T10:00:00.000Z" })],
    ["is snoozed", chat({ snoozedUntil: "2026-12-27T09:00:00.000Z" })],
    ["is a subagent chat", chat({ relationshipToParent: "subagent" })],
  ])("explains the menu path instead when the open chat %s", (_reason, open) => {
    expect(groupOffer(open, [chat({ id: "loose", title: "Loose chat" })])).toEqual({ unavailable: HOW_TO_GROUP });
  });

  it("explains the menu path while the open chat is watching another", () => {
    const watching = { watcherConversationId: "open", status: "watching" } as WatcherLinkView;
    const offer = (watchers: WatcherLinkView[]) => (
      offers({ conversations: [chat()], activeConversationId: "open", watchers })["create-group"]
    );

    expect(offer([watching])).toEqual({ unavailable: HOW_TO_GROUP });
    expect(offer([{ ...watching, status: "detached" }])).toHaveProperty("label");
  });

  it("explains the menu path when no chat is open", () => {
    expect(offers({ conversations: [chat()] })["create-group"]).toEqual({ unavailable: HOW_TO_GROUP });
  });

  it("offers a group again once a snooze has passed", () => {
    expect(groupOffer(chat({ snoozedUntil: "2026-12-26T09:00:00.000Z" }))).toHaveProperty("label");
  });

  it("offers a new profile only when there is a project and room for one", () => {
    const project = { id: "p", name: "Inertia" } as Project;
    const profiles = Array.from({ length: MAX_PROJECT_PROFILES }, (_, index) => ({ id: `${index}` }) as ProjectProfile);

    expect(offers({ projects: [project] })["new-profile"]).toEqual({ label: "New profile", run: expect.any(Function) });
    expect(offers({ projects: [{ ...project, workspaceKind: "scratch" }] })["new-profile"]).toEqual({
      unavailable: "Add a project first. Profiles are sets of projects.",
    });
    expect(offers({ projects: [project], projectProfiles: profiles })["new-profile"]).toEqual({
      unavailable: `Profiles are limited to ${MAX_PROJECT_PROFILES}.`,
    });
  });

  it("keeps Settings available and says why the rest is not while disconnected", () => {
    for (const disconnected of [offers(null), offers({ conversations: [chat()], activeConversationId: "open" }, false)]) {
      expect(disconnected["open-settings"]).toHaveProperty("label", "Open Settings");
      expect(disconnected["create-group"]).toEqual({ unavailable: "Available once Inertia reconnects." });
      expect(disconnected["new-profile"]).toEqual({ unavailable: "Available once Inertia reconnects." });
    }
  });
});
