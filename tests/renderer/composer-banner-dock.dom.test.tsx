import { join } from "node:path";

import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Composer } from "../../src/renderer/src/components/Composer";
import { StatusItem, StatusSurfaceProvider } from "../../src/renderer/src/components/status-surface/StatusSurface";
import { readSourceText } from "../helpers/source-text";
import { declarationsFor, parseCssRules } from "./css-rules";
import { composerProps, conversation } from "./composer-fixtures";

afterEach(() => {
  window.localStorage.clear();
});

const current = conversation("41414141-4141-4141-8141-414141414141");

const goal = {
  workflow: null,
  loading: false,
  busy: false,
  error: null,
  onRetry: async () => undefined,
  onSetGoal: async () => undefined,
  onClearGoal: async () => undefined,
};

function Workspace({ notice }: { notice: string | null }): React.JSX.Element {
  return (
    <StatusSurfaceProvider scope={current.id}>
      {notice && <StatusItem id="notice" kind="notice" icon={<i />} title={notice} />}
      <Composer {...composerProps(current, { goal })} />
    </StatusSurfaceProvider>
  );
}

describe("composer banner dock", () => {
  it("shows workspace notices in the status surface above the composer, never in the dock on its edge", () => {
    const view = render(<Workspace notice="Agent needs your answer" />);
    const composer = screen.getByRole("region", { name: "Message composer" });
    const shell = composer.parentElement!;
    const surface = shell.querySelector<HTMLElement>(":scope > [data-status-surface]")!;
    expect(shell).toHaveClass("composer-shell");
    expect(surface.nextElementSibling).toBe(composer);
    expect(within(surface).getByText("Agent needs your answer", { selector: ".status-title" })).toBeVisible();
    const dock = composer.querySelector<HTMLElement>(":scope > [data-composer-banner-dock]")!;
    expect(dock).toBe(composer.firstElementChild);
    expect(dock.nextElementSibling).toHaveClass("composer-queue-slot");
    expect(within(dock).queryByText("Agent needs your answer")).toBeNull();
    expect(composer.querySelector(":scope > .composer-surface")).not.toBeNull();

    view.rerender(<Workspace notice={null} />);
    expect(surface.querySelector(".status-surface-body")).toBeEmptyDOMElement();
  });

  it("brings its own status surface and mounts no dock for a composer outside a workspace without a goal", () => {
    render(<Composer {...composerProps(current)} />);
    const composer = screen.getByRole("region", { name: "Message composer" });
    expect(composer.querySelector("[data-composer-banner-dock]")).toBeNull();
    expect(composer.parentElement!.querySelectorAll(":scope > [data-status-surface]")).toHaveLength(1);
  });

  it("attaches the goal dock to the composer's top edge without changing the card, from tokens only", () => {
    const css = readSourceText(join(process.cwd(), "src/renderer/src/components/composer/ComposerBannerDock.css"));
    const rules = parseCssRules(css);
    const occupied = ".composer-shell .composer:has(> .composer-banner-dock > :not(:empty))";
    expect(declarationsFor(rules, occupied).get("display")).toBe("grid");
    expect(declarationsFor(rules, `${occupied} > .composer-surface`).get("grid-row-start")).toBe("2");
    expect(declarationsFor(rules, `${occupied} > .composer-ultra-glow`).get("grid-row-start")).toBe("2");
    expect(declarationsFor(rules, `${occupied}::after`).get("grid-row-start")).toBe("2");
    const dock = declarationsFor(rules, ".composer-banner-dock");
    expect(dock.get("border-bottom")).toBe("0");
    expect(dock.get("border-radius")).toBe("var(--radius-sm) var(--radius-sm) 0 0");
    expect(dock.get("background")).toBe("var(--surface-raised)");
    expect(declarationsFor(rules, ".composer-banner-dock:not(:has(> :not(:empty)))").get("display")).toBe("none");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/iu);
    expect(css).not.toMatch(/transition|animation/u);
    expect(css).toContain("@media (forced-colors: active)");
  });
});
