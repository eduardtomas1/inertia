// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { useLayoutEffect, useRef } from "react";

import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EmptyThreadHero } from "../../src/renderer/src/components/EmptyThreadHero";
import {
  COMPOSER_DOCK_FLIP_EASING,
  COMPOSER_DOCK_FLIP_MS,
  useComposerDockFlip,
} from "../../src/renderer/src/hooks/useComposerDockFlip";
import type { Project } from "../../src/shared/contracts";

function project(id: string, name: string, workspaceKind?: Project["workspaceKind"]): Project {
  return {
    id,
    name,
    path: `/workspace/${id}`,
    normalizedPath: `/workspace/${id}`,
    repositoryIdentity: null,
    repositoryRoot: null,
    repositoryRelativePath: ".",
    groupingMode: null,
    gitRepositoryLimit: 128,
    color: "#5661d8",
    status: "ready",
    createdAt: "2026-09-04T00:00:00.000Z",
    updatedAt: "2026-09-04T00:00:00.000Z",
    ...(workspaceKind ? { workspaceKind } : {}),
  };
}

const alpha = project("alpha", "Alpha");
const beta = project("beta", "Beta");
const scratch = project("scratch", "No project", "scratch");

afterEach(() => vi.restoreAllMocks());

describe("empty thread hero", () => {
  it("names the project in the heading and switches it from a foreground picker", () => {
    const onChange = vi.fn();
    render(<EmptyThreadHero project={alpha}
      picker={{ projects: [alpha, beta], selectedProject: alpha, disabled: false, onChange }} />);
    const heading = screen.getByRole("heading", { name: "What should we build in Alpha?", level: 3 });
    const trigger = within(heading).getByRole("button", { name: "Switch project, Alpha" });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const dialog = screen.getByRole("dialog", { name: "Choose project" });
    fireEvent.click(within(dialog).getByRole("option", { name: "Beta" }));
    expect(onChange).toHaveBeenCalledWith(beta);
  });

  it("opens the switcher from the keyboard and starts without a project from the quiet link", () => {
    const onChange = vi.fn();
    render(<EmptyThreadHero project={alpha}
      picker={{ projects: [alpha, beta], selectedProject: alpha, disabled: false, onChange }} />);
    const trigger = screen.getByRole("button", { name: "Switch project, Alpha" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(screen.getByRole("dialog", { name: "Choose project" })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByLabelText("Search projects"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "or start without a project" }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("keeps a plain heading without a picker and disables every control while the picker is locked", () => {
    const view = render(<EmptyThreadHero project={{ name: "  " }} />);
    expect(screen.getByRole("heading", { name: "What should we build in this project?" })).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    view.rerender(<EmptyThreadHero project={alpha}
      picker={{ projects: [alpha, beta], selectedProject: alpha, disabled: true, onChange: vi.fn() }} />);
    expect(screen.getByRole("button", { name: "Switch project, Alpha" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "or start without a project" })).toBeDisabled();
  });

  it("asks what to work on without a project and offers to choose one", () => {
    const onChange = vi.fn();
    render(<EmptyThreadHero project={scratch}
      picker={{ projects: [alpha, scratch], selectedProject: scratch, disabled: false, onChange }} />);
    expect(screen.getByRole("heading", { name: "What should we work on?" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "or choose a project" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Choose project" })).getByRole("option", { name: "Alpha" }));
    expect(onChange).toHaveBeenCalledWith(alpha);
  });

  it("styles the hero with tokens and gives motion and forced-colour fallbacks", () => {
    const css = readFileSync("src/renderer/src/components/EmptyThreadHero.css", "utf8");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/iu);
    expect(css).not.toMatch(/transition:[^;]*height/u);
    expect(css).toMatch(/\.empty-thread-project \{[^}]*color: var\(--text\);[^}]*font-weight: 500;/u);
    expect(css).toMatch(/\.empty-thread-subline \{[^}]*min-height: 26px;/u);
    expect(css).toMatch(/\.empty-thread-project\.is-picker > svg \{\s*display: inline-block;/u);
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("@media (forced-colors: active)");
    expect(readFileSync("src/renderer/src/styles.css", "utf8")).not.toContain(".empty-thread");
  });
});

const dockCapture: { current: () => void } = { current: () => undefined };
const captureDock = (): void => dockCapture.current();

function Dock({ centred, scope, top }: { centred: boolean; scope: string; top: number }): React.JSX.Element {
  const region = useRef<HTMLDivElement>(null);
  const capture = useComposerDockFlip(region, centred, scope);
  useLayoutEffect(() => {
    dockCapture.current = capture;
  }, [capture]);
  return <div ref={region} data-testid="region" data-top={top} />;
}

function mountDock() {
  const animate = vi.fn(() => {
    const target = new EventTarget() as EventTarget & { cancel: () => void };
    target.cancel = vi.fn(() => target.dispatchEvent(new Event("cancel")));
    return target;
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return { top: Number(this.dataset.top ?? 0) } as DOMRect;
  });
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
  return animate;
}

describe("composer dock glide", () => {
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "animate");
  });

  it("glides the composer captured at send from the centred hero to its dock with a transform only", () => {
    const animate = mountDock();
    const view = render(<Dock centred scope="chat-a" top={420} />);
    captureDock();
    view.rerender(<Dock centred={false} scope="chat-a" top={820} />);
    expect(animate).toHaveBeenCalledOnce();
    expect(animate).toHaveBeenCalledWith(
      [{ transform: "translateY(-400px)" }, { transform: "none" }],
      { duration: COMPOSER_DOCK_FLIP_MS, easing: COMPOSER_DOCK_FLIP_EASING },
    );
    const region = screen.getByTestId("region");
    expect(region).toHaveAttribute("data-composer-gliding", "true");
    const glide = animate.mock.results[0]!.value as EventTarget;
    glide.dispatchEvent(new Event("finish"));
    expect(region).not.toHaveAttribute("data-composer-gliding");
  });

  it("stays still without a send, across chats, when docked already, or with reduced motion", () => {
    const animate = mountDock();
    const view = render(<Dock centred scope="chat-a" top={420} />);
    view.rerender(<Dock centred={false} scope="chat-a" top={820} />);
    view.rerender(<Dock centred scope="chat-a" top={420} />);
    captureDock();
    view.rerender(<Dock centred={false} scope="chat-b" top={820} />);
    view.rerender(<Dock centred={false} scope="chat-b" top={820} />);
    captureDock();
    view.rerender(<Dock centred scope="chat-b" top={420} />);
    view.rerender(<Dock centred={false} scope="chat-b" top={820} />);
    expect(animate).not.toHaveBeenCalled();
    vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
    }) as MediaQueryList);
    view.rerender(<Dock centred scope="chat-b" top={420} />);
    captureDock();
    view.rerender(<Dock centred={false} scope="chat-b" top={820} />);
    expect(animate).not.toHaveBeenCalled();
  });

  it("cancels a running glide when the chat changes", () => {
    const animate = mountDock();
    const view = render(<Dock centred scope="chat-a" top={420} />);
    captureDock();
    view.rerender(<Dock centred={false} scope="chat-a" top={820} />);
    const glide = animate.mock.results[0]!.value as { cancel: () => void };
    view.rerender(<Dock centred={false} scope="chat-b" top={820} />);
    expect(glide.cancel).toHaveBeenCalledOnce();
    expect(screen.getByTestId("region")).not.toHaveAttribute("data-composer-gliding");
  });
});
