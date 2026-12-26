import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppNavigationOverlays } from "../../src/renderer/src/components/AppNavigationOverlays";
import type { PaletteWorkspaceCommand } from "../../src/renderer/src/utils/paletteWorkspaceCommands";
import type { AppSnapshot, ServerEvent } from "../../src/shared/contracts";
import { conversation } from "./composer-fixtures";
import { FixedSidebarProfiles, fixedSidebarProfiles, fixedWorkScope, profile, profileScope } from "./work-scope-fixtures";

const ranking = vi.hoisted(() => ({ calls: 0 }));

vi.mock("../../src/renderer/src/utils/paletteMatch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/utils/paletteMatch")>();
  return {
    ...actual,
    rankPaletteItems: ((...parameters: Parameters<typeof actual.rankPaletteItems>) => {
      ranking.calls += 1;
      return actual.rankPaletteItems(...parameters);
    }) as typeof actual.rankPaletteItems,
  };
});

const chat = conversation("11111111-1111-4111-8111-111111111111");
const snapshot = { projects: [], conversations: [chat] } as unknown as AppSnapshot;
const work = profile("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "Work");
const home = profile("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "Home", [], { position: 1 });
const profiles = fixedSidebarProfiles({ workScope: fixedWorkScope(profileScope([], work), [work, home]) });

function commands(fetch: () => void, detail = "Refresh remote branches."): PaletteWorkspaceCommand[] {
  return [
    { id: "git:fetch", group: "Git", label: "Fetch", detail, keywords: "git remote", icon: { kind: "git", action: "fetch" }, run: fetch },
    { id: "surface:plan", group: "Surfaces", label: "Open Plan", keywords: "surface steps", icon: { kind: "surface", surface: "plan" }, run: () => undefined },
  ];
}

function overlays(workspaceCommands: PaletteWorkspaceCommand[], setPaletteOpen: (open: boolean) => void = () => undefined): React.JSX.Element {
  return (
    <FixedSidebarProfiles profiles={profiles}>
      <AppNavigationOverlays
        snapshot={snapshot}
        paletteOpen
        paletteView="search"
        currentProjectId={null}
        newThreadShortcut="⌘N"
        setPaletteOpen={(open) => setPaletteOpen(open)}
        setWorkspaceView={() => undefined}
        selectProject={() => undefined}
        selectConversation={() => undefined}
        selectMessage={async () => false}
        sendCommand={() => new Promise<ServerEvent>(() => undefined)}
        createConversation={() => undefined}
        createConversationIn={() => undefined}
        openNoProjectChat={() => undefined}
        importProject={async () => undefined}
        openSettings={() => undefined}
        openTasks={() => undefined}
        addTask={() => undefined}
        workspaceCommands={workspaceCommands}
      />
    </FixedSidebarProfiles>
  );
}

async function search(): Promise<HTMLElement> {
  return screen.findByRole("combobox", { name: "Search commands, projects, chats, and messages" });
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

describe("command palette under layout renders", () => {
  it("does not rank its results again when the layout renders with new callbacks and an equal command list", async () => {
    const view = render(overlays(commands(() => undefined)));
    fireEvent.change(await search(), { target: { value: "fetch" } });
    expect(screen.getByRole("option", { name: /Fetch/u })).toBeInTheDocument();
    ranking.calls = 0;
    for (let renders = 0; renders < 3; renders += 1) view.rerender(overlays(commands(() => undefined)));
    expect(ranking.calls).toBe(0);
  });

  it("ranks again when a command changes and runs the newest handler for a command that kept its place", async () => {
    const first = vi.fn();
    const latest = vi.fn();
    const closed = vi.fn();
    const view = render(overlays(commands(first), closed));
    fireEvent.change(await search(), { target: { value: "fetch" } });
    ranking.calls = 0;
    view.rerender(overlays(commands(first, "Fetching…"), closed));
    expect(ranking.calls).toBeGreaterThan(0);
    expect(screen.getByRole("option", { name: /Fetch/u })).toHaveTextContent("Fetching…");
    view.rerender(overlays(commands(latest, "Fetching…"), closed));
    act(() => screen.getByRole("option", { name: /Fetch/u }).click());
    expect(latest).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledWith(false);
  });

  it("lists the profile commands it builds itself", async () => {
    render(overlays([]));
    fireEvent.change(await search(), { target: { value: "profile" } });
    const names = within(screen.getByRole("group", { name: "Profiles" })).getAllByRole("option")
      .map((option) => option.querySelector("strong")?.textContent);
    expect(names).toEqual(expect.arrayContaining(["Next profile", "Previous profile", "Switch to Home"]));
    fireEvent.click(screen.getByRole("option", { name: /Switch to Home/u }));
    expect(profiles.workScope.select).toHaveBeenCalledWith({ kind: "profile", profileId: home.id });
  });
});
