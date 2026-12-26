import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useProfileControls } from "../../src/renderer/src/hooks/useProfileControls";
import type { ServerEvent } from "../../src/shared/contracts";
import { fixedWorkScope, profile } from "./work-scope-fixtures";

const work = profile("work", "Work");
const personal = profile("personal", "Personal", [], { position: 1 });

type Run = Parameters<typeof useProfileControls>[0]["run"];

function mount(options: { platform?: string; paletteOpen?: boolean; run?: Run } = {}) {
  const run = vi.fn<Run>(options.run ?? (() => Promise.resolve({} as ServerEvent)));
  const view = renderHook(() => useProfileControls({
    platform: options.platform ?? "darwin",
    workScope: fixedWorkScope(undefined, [work, personal]),
    paletteOpen: options.paletteOpen ?? false,
    run,
  }));
  return { run, controls: view.result.current };
}

describe("profile controls", () => {
  it("sends each profile change as a quiet runtime command", () => {
    const { run, controls } = mount();
    const draft = { name: "Client", color: "green" as const, projectIds: ["studio"] };
    controls.actions.create("new", draft);
    controls.actions.update("work", { name: "Office" });
    controls.actions.reorder(["personal", "work"]);
    controls.actions.remove("work");
    expect(run.mock.calls).toEqual([
      ["project-profile.create", { type: "project-profile.create", payload: { profileId: "new", ...draft } }, { passive: true }],
      ["project-profile.update", { type: "project-profile.update", payload: { profileId: "work", name: "Office" } }, { passive: true }],
      ["project-profile.reorder", { type: "project-profile.reorder", payload: { profileIds: ["personal", "work"] } }, { passive: true }],
      ["project-profile.delete", { type: "project-profile.delete", payload: { profileId: "work" } }, { passive: true }],
    ]);
  });

  it("leaves a refused change to the runtime's own error notice", () => {
    const { controls } = mount({ run: () => Promise.reject(new Error("Profiles are limited to 24.")) });
    expect(() => controls.actions.remove("work")).not.toThrow();
  });

  it("offers the swipe on macOS only and labels chips for the platform", () => {
    const mac = mount().controls;
    const windows = mount({ platform: "win32" }).controls;
    expect(mac.swipeEnabled).toBe(true);
    expect(windows.swipeEnabled).toBe(false);
    expect(mac.chipShortcutLabel(1)).toBe("⌃2");
    expect(windows.chipShortcutLabel(1)).toBe("Alt+2");
  });

  it("lists palette commands only while the palette is open", () => {
    expect(mount().controls.paletteCommands).toEqual([]);
    expect(mount({ paletteOpen: true }).controls.paletteCommands.map(({ label }) => label)).toEqual([
      "Next profile",
      "Previous profile",
      "Switch to Work",
      "Switch to Personal",
    ]);
  });
});
