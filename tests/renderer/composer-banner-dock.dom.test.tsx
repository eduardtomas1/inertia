import { join } from "node:path";

import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Composer } from "../../src/renderer/src/components/Composer";
import {
  ComposerBannerHostProvider,
  WorkspaceComposerBanners,
  useComposerBannerHost,
} from "../../src/renderer/src/components/composer/ComposerBannerDock";
import { readSourceText } from "../helpers/source-text";
import { declarationsFor, parseCssRules } from "./css-rules";
import { composerProps, conversation } from "./composer-fixtures";

afterEach(() => {
  window.localStorage.clear();
});

const current = conversation("41414141-4141-4141-8141-414141414141");

function DockedWorkspace({ notice }: { notice: string | null }): React.JSX.Element {
  const [host, register] = useComposerBannerHost();
  return (
    <>
      <WorkspaceComposerBanners host={host}>
        {notice && <p className="pending-input-notice">{notice}</p>}
      </WorkspaceComposerBanners>
      <ComposerBannerHostProvider register={register}>
        <Composer {...composerProps(current)} />
      </ComposerBannerHostProvider>
    </>
  );
}

describe("composer banner dock", () => {
  it("renders workspace notices inside the composer's dock, attached above the card surface", () => {
    const view = render(<DockedWorkspace notice="Agent needs your answer" />);
    const composer = screen.getByRole("region", { name: "Message composer" });
    const dock = composer.querySelector<HTMLElement>(":scope > [data-composer-banner-dock]")!;
    expect(dock).toBe(composer.firstElementChild);
    expect(within(dock).getByText("Agent needs your answer")).toBeVisible();
    expect(dock.querySelector(".composer-banner-slot > .pending-input-notice")).not.toBeNull();
    expect(document.querySelector(".composer-banner-dock.is-detached")).toBeNull();
    expect(composer.querySelector(":scope > .composer-surface")).not.toBeNull();

    view.rerender(<DockedWorkspace notice={null} />);
    expect(within(dock).queryByText("Agent needs your answer")).toBeNull();
    expect(dock.querySelector(".composer-banner-slot")).toBeEmptyDOMElement();
  });

  it("keeps workspace notices visible in a detached dock when no composer is mounted", () => {
    render(
      <WorkspaceComposerBanners host={null}>
        <p className="pending-input-notice">Read-only chat notice</p>
      </WorkspaceComposerBanners>,
    );
    const dock = screen.getByText("Read-only chat notice").parentElement!;
    expect(dock).toHaveClass("composer-banner-dock", "is-detached");
    expect(dock).toHaveAttribute("data-composer-banner-dock");
  });

  it("mounts no host slot for a composer outside a workspace", () => {
    render(<Composer {...composerProps(current)} />);
    const composer = screen.getByRole("region", { name: "Message composer" });
    const dock = composer.querySelector(":scope > [data-composer-banner-dock]")!;
    expect(dock.querySelector(".composer-banner-slot")).toBeNull();
    expect(dock).toBeEmptyDOMElement();
  });

  it("attaches the dock to the composer's top edge without changing the card, from tokens only", () => {
    const css = readSourceText(join(process.cwd(), "src/renderer/src/components/composer/ComposerBannerDock.css"));
    const rules = parseCssRules(css);
    const occupied = ".composer-shell .composer:has(> .composer-banner-dock > :not(:empty))";
    expect(declarationsFor(rules, occupied).get("display")).toBe("grid");
    expect(declarationsFor(rules, `${occupied} > .composer-surface`).get("grid-row-start")).toBe("2");
    expect(declarationsFor(rules, `${occupied} > .composer-ultra-glow`).get("grid-row-start")).toBe("2");
    const dock = declarationsFor(rules, ".composer-banner-dock");
    expect(dock.get("border-bottom")).toBe("0");
    expect(dock.get("border-radius")).toBe("var(--radius-sm) var(--radius-sm) 0 0");
    expect(dock.get("background")).toBe("var(--surface-raised)");
    expect(declarationsFor(rules, ".composer-banner-dock .composer-banner-slot").get("display")).toBe("contents");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/iu);
    expect(css).not.toMatch(/transition:[^;]*\b(?:height|max-height|grid-template-rows)\b/u);
    expect(css).toContain("@starting-style");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("@media (forced-colors: active)");
    const banner = readSourceText(join(process.cwd(), "src/renderer/src/components/composer/LimitResetBanner.css"));
    expect(banner).not.toContain(".composer:has(> .limit-reset)");
  });
});
