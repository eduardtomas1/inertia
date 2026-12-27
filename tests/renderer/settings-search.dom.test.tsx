import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Project } from "../../src/shared/contracts";
import { defaultProjectPreferences } from "../../src/shared/project-preference-defaults";
import { openSettingsCategory, RoutedSettingsView, settingsCategoryRow, settingsViewProps, showSettingsIndex } from "./settings-view-fixtures";

function project(id: string, name: string): Project {
  return {
    id,
    name,
    path: `/workspace/${name.toLowerCase()}`,
    normalizedPath: `/workspace/${name.toLowerCase()}`,
    repositoryIdentity: null,
    repositoryRoot: `/workspace/${name.toLowerCase()}`,
    repositoryRelativePath: "",
    groupingMode: null,
    gitRepositoryLimit: 16,
    color: "#5661d8",
    status: "ready",
    createdAt: "2026-09-09T08:00:00.000Z",
    updatedAt: "2026-09-09T08:00:00.000Z",
    preferences: defaultProjectPreferences(),
  };
}

const studio = project("11111111-1111-4111-8111-111111111111", "Studio");
const website = project("22222222-2222-4222-8222-222222222222", "Website");

function searchField(): HTMLElement {
  return screen.getByRole("combobox", { name: "Search settings" });
}

function type(value: string): HTMLElement {
  const field = searchField();
  fireEvent.change(field, { target: { value } });
  return field;
}

function results(): HTMLElement {
  return screen.getByRole("listbox", { name: "Matching settings" });
}

async function chooseProject(name: string): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: "Choose project" }));
  fireEvent.click(await screen.findByRole("option", { name }));
  expect(screen.getByRole("button", { name: "Choose project" })).toHaveTextContent(name);
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Object.defineProperty(window, "inertia", {
    configurable: true,
    value: { getPlatform: () => "darwin", getAppHealth: vi.fn(async () => null) },
  });
});

afterEach(() => {
  Reflect.deleteProperty(window, "inertia");
});

describe("Settings search", () => {
  it("shows a slash hint until something is typed and moves between the field and the categories with the arrow keys", () => {
    render(<RoutedSettingsView {...settingsViewProps()} />);
    const field = searchField();
    expect(field.parentElement!.querySelector("kbd")).toHaveTextContent("/");
    expect(field).toHaveAttribute("aria-keyshortcuts", "/");
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(settingsCategoryRow("Appearance")).toHaveFocus();
    fireEvent.keyDown(settingsCategoryRow("Appearance"), { key: "ArrowDown" });
    expect(settingsCategoryRow("Chats")).toHaveFocus();
    fireEvent.keyDown(settingsCategoryRow("Chats"), { key: "End" });
    expect(settingsCategoryRow("Help")).toHaveFocus();
    fireEvent.keyDown(settingsCategoryRow("Help"), { key: "ArrowDown" });
    expect(settingsCategoryRow("Help")).toHaveFocus();
    fireEvent.keyDown(settingsCategoryRow("Help"), { key: "Home" });
    expect(settingsCategoryRow("Appearance")).toHaveFocus();
    fireEvent.keyDown(settingsCategoryRow("Appearance"), { key: "ArrowUp" });
    expect(field).toHaveFocus();
    type("wrap");
    expect(field.parentElement!.querySelector("kbd")).toBeNull();
  });

  it("replaces the section list with matches grouped by section and highlights the matching words", () => {
    render(<RoutedSettingsView {...settingsViewProps()} />);
    expect(screen.getByRole("navigation", { name: "Settings sections" })).toBeInTheDocument();
    const field = type("wrap");
    expect(screen.queryByRole("navigation", { name: "Settings sections" })).not.toBeInTheDocument();
    expect(field).toHaveAttribute("aria-expanded", "true");
    const chats = within(results()).getByRole("group", { name: "Chats" });
    expect(within(chats).getAllByRole("option").map((option) => option.textContent))
      .toEqual(["Wrap code by default", "Wrap long diff lines"]);
    expect([...results().querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual(["Wrap", "Wrap"]);
    expect(screen.getByText("2 settings")).toHaveAttribute("role", "status");
  });

  it("moves through results with the arrow keys and opens the chosen row with Enter", async () => {
    render(<RoutedSettingsView {...settingsViewProps()} />);
    const field = type("wrap");
    const [code, diff] = within(results()).getAllByRole("option");
    expect(field).toHaveAttribute("aria-activedescendant", code!.id);
    expect(code).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(field).toHaveAttribute("aria-activedescendant", diff!.id);
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(field).toHaveAttribute("aria-activedescendant", code!.id);
    fireEvent.keyDown(field, { key: "ArrowUp" });
    expect(field).toHaveAttribute("aria-activedescendant", diff!.id);

    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Wrap long diff lines" })).toHaveFocus());
    expect(screen.getByRole("heading", { level: 2, name: "Chats" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Search settings" })).not.toBeInTheDocument();
  });

  it("returns to the same results after opening one, with the opened result still chosen", async () => {
    render(<RoutedSettingsView {...settingsViewProps()} />);
    const field = type("wrap");
    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Wrap long diff lines" })).toHaveFocus());
    showSettingsIndex();
    expect(searchField()).toHaveValue("wrap");
    expect(searchField()).toHaveFocus();
    expect(screen.queryByRole("navigation", { name: "Settings sections" })).not.toBeInTheDocument();
    expect(within(results()).getByRole("option", { name: "Wrap long diff lines" })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(searchField(), { key: "ArrowUp" });
    fireEvent.keyDown(searchField(), { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Wrap code by default" })).toHaveFocus());
    showSettingsIndex();
    expect(within(results()).getByRole("option", { name: "Wrap code by default" })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(searchField(), { key: "Escape" });
    expect(searchField()).toHaveValue("");
    expect(screen.getByRole("navigation", { name: "Settings sections" })).toBeInTheDocument();
  });

  it("keeps the query through a category opened from the list and selects it when / starts a new search", () => {
    render(<RoutedSettingsView {...settingsViewProps()} />);
    type("wrap");
    fireEvent.click(within(results()).getByRole("option", { name: "Wrap code by default" }));
    fireEvent.keyDown(screen.getByRole("heading", { level: 2, name: "Chats" }), { key: "/" });
    const field = searchField() as HTMLInputElement;
    expect(field).toHaveFocus();
    expect(field).toHaveValue("wrap");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 4]);
  });

  it("starts with an empty search the next time Settings is opened", () => {
    const view = render(<RoutedSettingsView {...settingsViewProps()} />);
    type("wrap");
    view.unmount();
    render(<RoutedSettingsView {...settingsViewProps()} />);
    expect(searchField()).toHaveValue("");
    expect(screen.getByRole("navigation", { name: "Settings sections" })).toBeInTheDocument();
  });

  it("opens a row with a click, and one inside a closed disclosure", async () => {
    render(<RoutedSettingsView {...settingsViewProps()} />);
    type("density");
    fireEvent.click(within(results()).getByRole("option", { name: "Text density" }));
    await waitFor(() => expect(within(screen.getByRole("radiogroup", { name: "Text density" })).getAllByRole("radio")
      .some((radio) => radio === document.activeElement)).toBe(true));

    showSettingsIndex();
    type("animate tool");
    fireEvent.click(within(results()).getByRole("option", { name: "Animate tool and step activity" }));
    const row = document.querySelector<HTMLElement>('[data-setting-id="working-indicator-activity"]')!;
    await waitFor(() => expect(row.contains(document.activeElement)).toBe(true));
    expect(row.closest("details")).toHaveProperty("open", true);
  });

  it("clears the query on the first Escape and leaves the second Escape to Settings", () => {
    render(<RoutedSettingsView {...settingsViewProps()} />);
    const field = type("theme");
    expect(fireEvent.keyDown(field, { key: "Escape" })).toBe(false);
    expect(field).toHaveValue("");
    expect(screen.getByRole("navigation", { name: "Settings sections" })).toBeInTheDocument();
    expect(fireEvent.keyDown(field, { key: "Escape" })).toBe(true);
  });

  it("keeps its results apart from another Settings view on the page", () => {
    const views = [render(<RoutedSettingsView {...settingsViewProps()} />), render(<RoutedSettingsView {...settingsViewProps()} />)];
    const fields = views.map(({ container }) => within(container).getByRole("combobox", { name: "Search settings" }));
    for (const field of fields) fireEvent.change(field, { target: { value: "wrap" } });
    views.forEach(({ container }, index) => {
      const list = within(container).getByRole("listbox", { name: "Matching settings" });
      expect(document.getElementById(fields[index]!.getAttribute("aria-controls")!)).toBe(list);
      const chosen = within(list).getByRole("option", { selected: true });
      expect(document.getElementById(fields[index]!.getAttribute("aria-activedescendant")!)).toBe(chosen);
    });
  });

  it("shows one plain line when nothing matches", () => {
    render(<RoutedSettingsView {...settingsViewProps()} />);
    const field = type("zzzz");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByText("No settings match")).toHaveAttribute("role", "status");
    expect(field).toHaveAttribute("aria-expanded", "false");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field).toHaveValue("zzzz");
  });

  it("opens project rows for the first project and names it in the project picker", async () => {
    render(<RoutedSettingsView {...settingsViewProps({
      target: { section: "projects" },
      projects: [studio, website],
      onReportCommand: vi.fn(async () => ({ type: "request.ok" as const, requestId: "search" })),
    })} />);
    expect(await screen.findByRole("button", { name: "Choose project" })).toHaveTextContent("All projects");
    showSettingsIndex();
    const field = type("pin to top");
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Pin to top of project lists" })).toHaveFocus());
    expect(screen.getByRole("button", { name: "Choose project" })).toHaveTextContent("Studio");
  });

  it("keeps the project the settings were opened for", async () => {
    render(<RoutedSettingsView {...settingsViewProps({
      target: { section: "projects", projectId: website.id },
      projects: [studio, website],
      onReportCommand: vi.fn(async () => ({ type: "request.ok" as const, requestId: "search" })),
    })} />);
    expect(await screen.findByRole("button", { name: "Choose project" })).toHaveTextContent("Website");
    showSettingsIndex();
    const field = type("colour shows");
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(document.querySelector('[data-setting-id="project-colour-emphasis"]')!.contains(document.activeElement)).toBe(true));
    expect(screen.getByRole("button", { name: "Choose project" })).toHaveTextContent("Website");
  });

  it("keeps the project chosen in the picker when a project row is found", async () => {
    render(<RoutedSettingsView {...settingsViewProps({
      target: { section: "projects" },
      projects: [studio, website],
      onReportCommand: vi.fn(async () => ({ type: "request.ok" as const, requestId: "search" })),
    })} />);
    await chooseProject("Website");
    showSettingsIndex();
    fireEvent.keyDown(type("pin to top"), { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Pin to top of project lists" })).toHaveFocus());
    expect(screen.getByRole("button", { name: "Choose project" })).toHaveTextContent("Website");
  });

  it("opens a project row for a project that still exists when the remembered one was removed", async () => {
    const withProjects = (projects: Project[]) => <RoutedSettingsView {...settingsViewProps({
      target: { section: "projects" },
      projects,
      onReportCommand: vi.fn(async () => ({ type: "request.ok" as const, requestId: "search" })),
    })} />;
    const view = render(withProjects([studio, website]));
    await chooseProject("Website");
    showSettingsIndex();
    view.rerender(withProjects([studio]));
    fireEvent.keyDown(type("pin to top"), { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Pin to top of project lists" })).toHaveFocus());
    expect(screen.getByRole("button", { name: "Choose project" })).toHaveTextContent("Studio");
    expect(screen.queryByText("This project is no longer available. Choose another project.")).not.toBeInTheDocument();
  });

  it("opens the all-projects rows after a project was chosen in the picker", async () => {
    render(<RoutedSettingsView {...settingsViewProps({
      target: { section: "projects" },
      projects: [studio, website],
      onReportCommand: vi.fn(async () => ({ type: "request.ok" as const, requestId: "search" })),
    })} />);
    await chooseProject("Website");
    showSettingsIndex();
    fireEvent.keyDown(type("compact sidebar"), { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Compact sidebar" })).toHaveFocus());
    expect(screen.getByRole("button", { name: "Choose project" })).toHaveTextContent("All projects");
  });

  it("remembers the chosen project when Projects is opened again from the section list", async () => {
    render(<RoutedSettingsView {...settingsViewProps({
      target: { section: "projects" },
      projects: [studio, website],
      onReportCommand: vi.fn(async () => ({ type: "request.ok" as const, requestId: "search" })),
    })} />);
    await chooseProject("Website");
    openSettingsCategory("Chats");
    openSettingsCategory("Projects");
    expect(await screen.findByRole("button", { name: "Choose project" })).toHaveTextContent("Website");
  });

  it("leaves out project rows when there are no projects", () => {
    render(<RoutedSettingsView {...settingsViewProps()} />);
    type("pin to top");
    expect(screen.getByText("No settings match")).toBeInTheDocument();
    type("compact sidebar");
    expect(within(results()).getByRole("option", { name: "Compact sidebar" })).toBeInTheDocument();
  });
});
