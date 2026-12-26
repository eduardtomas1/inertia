import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Suspense, type ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { lazySurface } from "../../src/renderer/src/components/lazySurface";
import { WindowErrorBoundary } from "../../src/renderer/src/components/WindowErrorBoundary";
import {
  failedControl,
  failedMenuItem,
  failedNotice,
  failedPopover,
  failedQuietly,
} from "../../src/renderer/src/components/surfaceFailure";

type Module = { default: ComponentType<{ name: string }> };
const ready: Module = { default: ({ name }) => <p>{name} ready</p> };
const missing = (): Promise<Module> => Promise.reject(new Error("missing chunk"));

function show(children: React.ReactNode) {
  return render(
    <WindowErrorBoundary>
      <textarea aria-label="Message" />
      <Suspense fallback={<p>Loading</p>}>{children}</Suspense>
    </WindowErrorBoundary>,
  );
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("lazySurface", () => {
  it("keeps the window and loads the chunk again on every Retry", async () => {
    const load = vi.fn<() => Promise<Module>>()
      .mockImplementationOnce(missing)
      .mockImplementationOnce(missing)
      .mockResolvedValue(ready);
    const Surface = lazySurface(load, failedNotice("The panel"));
    show(<Surface name="Panel" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("The panel could not be loaded.");
    expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    expect(load).toHaveBeenCalledTimes(2);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    expect(await screen.findByText("Panel ready")).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("tries again when a surface that failed is closed and opened again", async () => {
    const load = vi.fn<() => Promise<Module>>().mockImplementationOnce(missing).mockResolvedValue(ready);
    const Surface = lazySurface(load, failedQuietly);
    const first = show(<Surface name="Panel" />);
    await act(async () => undefined);
    expect(screen.queryByText("Panel ready")).not.toBeInTheDocument();
    first.unmount();
    show(<Surface name="Panel" />);
    expect(await screen.findByText("Panel ready")).toBeInTheDocument();
  });

  it("leaves a mounted copy alone when another copy retries", async () => {
    const mounts = vi.fn();
    const load = vi.fn<() => Promise<Module>>().mockImplementationOnce(missing).mockResolvedValue({
      default: ({ name }) => <p ref={(node) => { if (node) mounts(name); }}>{name} ready</p>,
    });
    const Surface = lazySurface(load, failedNotice("The panel"));
    show(<><Surface name="First" /><Surface name="Second" /></>);
    const [first] = await screen.findAllByRole("button", { name: "Retry" });
    await act(async () => fireEvent.click(first!));
    expect(await screen.findByText("First ready")).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    expect(await screen.findByText("Second ready")).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("names the failed surface in menus and in single controls", async () => {
    const Item = lazySurface(missing, failedMenuItem("The Open in menu"));
    const Control = lazySurface(missing, failedControl("Application updates"));
    const Popover = lazySurface(missing, failedPopover("The branch menu"));
    show(<><div role="menu"><Item name="" /></div><Control name="" /><Popover name="" /></>);
    expect(await screen.findByRole("menuitem", { name: "The Open in menu could not be loaded. Retry" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Application updates could not be loaded. Retry" })).toBeInTheDocument();
    expect(screen.getByRole("alert").closest(".header-popover")).not.toBeNull();
  });
});

describe("lazy surfaces in the source", () => {
  const root = join(process.cwd(), "src/renderer/src");
  const sources = readdirSync(root, { recursive: true, encoding: "utf8" })
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => /\.tsx?$/u.test(path))
    .map((path) => ({ path, source: readFileSync(join(root, path), "utf8") }));

  it("uses React's lazy only behind the shared boundary", () => {
    const direct = sources
      .filter(({ path }) => !path.startsWith("components/composer/"))
      .filter(({ source }) => /import\s*\{[^}]*\blazy\b[^}]*\}\s*from "react"/u.test(source))
      .map(({ path }) => path);
    expect(direct).toEqual(["components/lazySurface.tsx"]);
  });

  it("keeps one boundary for surfaces and one for the window", () => {
    const boundaries = sources
      .filter(({ source }) => source.includes("getDerivedStateFromError"))
      .map(({ path }) => path)
      .sort();
    expect(boundaries).toEqual(["components/SurfaceBoundary.tsx", "components/WindowErrorBoundary.tsx"]);
  });
});
