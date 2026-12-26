import { describe, expect, it, vi } from "vitest";

import { profilePaletteCommands } from "../../src/renderer/src/utils/profilePaletteCommands";
import {
  ALL_PROJECTS,
  resolveWorkScope,
  workScopeOrder,
  type WorkScopeSelection,
} from "../../src/renderer/src/utils/workScope";
import type { Project } from "../../src/shared/contracts";
import type { ProjectProfile } from "../../src/shared/project-profiles";
import { profile } from "./work-scope-fixtures";

const projects = [{ id: "studio", name: "Studio" }, { id: "site", name: "Site" }] as Project[];
const work = profile("work", "Work", ["studio"]);
const personal = profile("personal", "Personal", ["site"], { position: 1 });

function commands(selection: WorkScopeSelection, profiles: readonly ProjectProfile[], platform = "darwin") {
  const scope = resolveWorkScope(selection, projects, profiles);
  const select = vi.fn();
  const step = vi.fn(() => true);
  const list = profilePaletteCommands({ platform, scope, profiles, order: workScopeOrder(profiles, scope), select, step });
  return { list, select, step };
}

describe("profile commands in the palette", () => {
  it("offers nothing until a profile or a narrowed scope exists", () => {
    expect(commands(ALL_PROJECTS, []).list).toEqual([]);
  });

  it("lists stepping and every other scope with its shortcut", () => {
    const { list } = commands({ kind: "profile", profileId: "work" }, [work, personal]);
    expect(list.map(({ id, group, label, shortcut }) => [id, group, label, shortcut])).toEqual([
      ["profile:next", "Profiles", "Next profile", "⌘⌥→"],
      ["profile:previous", "Profiles", "Previous profile", "⌘⌥←"],
      ["profile:show:all", "Profiles", "Show all projects", "⌃1"],
      ["profile:show:profile:personal", "Profiles", "Switch to Personal", "⌃3"],
    ]);
  });

  it("runs the matching switch", () => {
    const { list, select, step } = commands(ALL_PROJECTS, [work, personal], "linux");
    expect(list.map(({ label, shortcut }) => [label, shortcut])).toEqual([
      ["Next profile", "Ctrl+Alt+→"],
      ["Previous profile", "Ctrl+Alt+←"],
      ["Switch to Work", "Alt+2"],
      ["Switch to Personal", "Alt+3"],
    ]);
    list[0]!.run();
    list[1]!.run();
    list[3]!.run();
    expect(step.mock.calls).toEqual([[1], [-1]]);
    expect(select).toHaveBeenCalledExactlyOnceWith({ kind: "profile", profileId: "personal" });
  });

  it("offers a way back from a single chosen project without listing that project", () => {
    const { list } = commands({ kind: "project", projectId: "studio" }, []);
    expect(list.map(({ label }) => label)).toEqual(["Next profile", "Previous profile", "Show all projects"]);
  });
});
