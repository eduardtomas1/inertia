// @vitest-environment happy-dom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { useLoadedSurface } from "../../src/renderer/src/hooks/useLoadedSurface";
import { failedDialog, failedFloatingMenu, failedNotice } from "../../src/renderer/src/components/surfaceFailure";
import { createSurfaceLoader, type SurfaceLoader } from "../../src/renderer/src/utils/surfaceLoader";

function ReadySurface(): React.JSX.Element {
  return <p>Surface ready</p>;
}

function Harness({
  loader,
}: {
  loader: SurfaceLoader<{ default: typeof ReadySurface }>;
}): React.JSX.Element {
  const Surface = useLoadedSurface(loader, true, failedNotice("The surface"));
  return Surface ? <Surface /> : <p>Loading surface</p>;
}

describe("useLoadedSurface", () => {
  it("renders a prefetched surface without starting another async handoff", () => {
    const module = { default: ReadySurface };
    const loader = Object.assign(vi.fn(async () => module), {
      peek: () => module,
    });

    render(<Harness loader={loader} />);

    expect(screen.getByText("Surface ready")).toBeTruthy();
    expect(loader).not.toHaveBeenCalled();
  });

  it("loads an unprefetched surface and replaces the fallback", async () => {
    const module = { default: ReadySurface };
    let loaded: typeof module | null = null;
    const loader = Object.assign(
      vi.fn(async () => {
        loaded = module;
        return module;
      }),
      { peek: () => loaded },
    );

    render(<Harness loader={loader} />);

    expect(screen.getByText("Loading surface")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("Surface ready")).toBeTruthy());
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("shows the failure where the surface would be, and loads it again on Retry", async () => {
    const load = vi.fn()
      .mockRejectedValueOnce(new Error("missing chunk"))
      .mockRejectedValueOnce(new Error("missing chunk"))
      .mockResolvedValue({ default: ReadySurface });
    const loader = createSurfaceLoader<{ default: typeof ReadySurface }>(load);
    render(<><textarea aria-label="Message" /><Harness loader={loader} /></>);

    expect(await screen.findByRole("alert")).toHaveTextContent("The surface could not be loaded.");
    expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The surface could not be loaded.");
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Surface ready")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offers Retry and Close for a dialog, and tries again when it is opened again", async () => {
    const load = vi.fn()
      .mockRejectedValueOnce(new Error("missing chunk"))
      .mockResolvedValue({ default: () => <p>Dialog ready</p> });
    const loader = createSurfaceLoader<{ default: React.ComponentType<{ onClose: () => void }> }>(load);
    function Host(): React.JSX.Element {
      const [open, setOpen] = useState(false);
      const Dialog = useLoadedSurface(loader, open, failedDialog("Usage"));
      return <><button type="button" onClick={() => setOpen(true)}>Open</button>{open && Dialog && <Dialog onClose={() => setOpen(false)} />}</>;
    }
    render(<Host />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);

    expect(await screen.findByRole("dialog", { name: "Usage could not be loaded" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    fireEvent.click(opener);
    expect(await screen.findByText("Dialog ready")).toBeInTheDocument();
  });

  it("keeps a floating menu's own popover registered while it reports the failure", async () => {
    type MenuProps = { onDismiss: (reason: "selection") => void; onSetPopover: (node: HTMLDivElement | null) => void };
    const loader = createSurfaceLoader<{ default: React.ComponentType<MenuProps> }>(() => Promise.reject(new Error("missing chunk")));
    const onDismiss = vi.fn();
    const onSetPopover = vi.fn();
    function Host(): React.JSX.Element | null {
      const Menu = useLoadedSurface(loader, true, failedFloatingMenu("The chat menu"));
      return Menu && <Menu onDismiss={onDismiss} onSetPopover={onSetPopover} />;
    }
    render(<Host />);

    const dialog = await screen.findByRole("dialog", { name: "The chat menu could not be loaded" });
    expect(onSetPopover.mock.calls[0]?.[0]).toContainElement(dialog);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onDismiss).toHaveBeenCalledWith("selection");
  });
});
