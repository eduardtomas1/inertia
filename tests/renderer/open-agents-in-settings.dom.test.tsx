import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SettingsView } from "../../src/renderer/src/components/SettingsView";
import { DELEGATED_AGENT_OPEN_TARGET_KEY } from "../../src/renderer/src/components/orchestration/delegated-agent-open-target";
import { settingsViewProps } from "./settings-view-fixtures";

beforeEach(() => {
  window.localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  Object.defineProperty(window, "inertia", {
    configurable: true,
    value: { getPlatform: () => "darwin", getAppHealth: vi.fn(async () => null) },
  });
});

afterEach(() => {
  Reflect.deleteProperty(window, "inertia");
});

describe("Open agents in setting", () => {
  it("defaults to the side panel and stores the main view choice on this device", async () => {
    const onUpdate = vi.fn(async () => undefined);
    render(<SettingsView {...settingsViewProps({ target: { section: "chats" }, onUpdate })} />);
    const group = await screen.findByRole("region", { name: "Delegated tasks" });
    const radios = within(group).getByRole("radiogroup", { name: "Open agents in" });
    expect(within(radios).getByRole("radio", { name: "Side panel" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(radios).getByRole("radio", { name: "Main view" }));
    await waitFor(() => expect(within(radios).getByRole("radio", { name: "Main view" })).toHaveAttribute("aria-checked", "true"));
    expect(window.localStorage.getItem(DELEGATED_AGENT_OPEN_TARGET_KEY)).toBe("main");
    expect(onUpdate).not.toHaveBeenCalled();
    fireEvent.click(within(radios).getByRole("radio", { name: "Side panel" }));
    await waitFor(() => expect(window.localStorage.getItem(DELEGATED_AGENT_OPEN_TARGET_KEY)).toBeNull());
  });

  it("shows a stored choice and is found by search", async () => {
    window.localStorage.setItem(DELEGATED_AGENT_OPEN_TARGET_KEY, "main");
    render(<SettingsView {...settingsViewProps({ target: { section: "appearance" } })} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Search settings" }), { target: { value: "side panel" } });
    const results = screen.getByRole("listbox", { name: "Matching settings" });
    fireEvent.click(within(within(results).getByRole("group", { name: "Chats" })).getByRole("option", { name: "Open agents in" }));
    await waitFor(() => {
      const row = document.querySelector<HTMLElement>('[data-setting-id="open-agents-in"]');
      expect(row?.contains(document.activeElement)).toBe(true);
    });
    expect(screen.getByRole("radio", { name: "Main view" })).toHaveAttribute("aria-checked", "true");
  });
});
