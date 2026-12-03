import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ModelChooser } from "../../src/renderer/src/components/ModelChooser";
import type { ComposerModelRoute } from "../../src/renderer/src/utils/modelChooserRoutes";
import type { ModelSearchRoute } from "../../src/renderer/src/utils/modelSearch";
import {
  continuationIdentityForSelection,
  providerNativeModelSelection,
} from "../../src/shared/model-routing";

function catalogRoute(index: number): ComposerModelRoute {
  const base = currentRoute();
  const modelId = `team-model-${String(index).padStart(4, "0")}`;
  const selection = {
    ...base.selection,
    modelId,
    alias: `Team Model ${index}`,
  };
  return {
    ...base,
    key: `route-${index}`,
    displayName: `Team Model ${index}`,
    modelId,
    alias: selection.alias,
    selection,
    continuationIdentity: continuationIdentityForSelection(
      selection,
      `opaque-team-route-${index}`,
      true,
    ),
  };
}

const localStorageDescriptor = Object.getOwnPropertyDescriptor(
  window,
  "localStorage",
);

function storage(): Storage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null,
    get length() {
      return values.size;
    },
  };
}

function deferred(): {
  promise: Promise<void>;
  resolve: () => void;
} {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function currentRoute(): ComposerModelRoute {
  const selection = {
    ...providerNativeModelSelection({
      providerId: "codex",
      modelId: "team-alpha",
      alias: "Team Alpha",
      reasoningEffort: "high",
    }),
    backendProfileId: "custom:team",
    backendProfileDisplayName: "Team gateway",
    backendConfigurationRevision: 5,
  };
  return {
    key: "current-team-alpha",
    displayName: "Team Alpha",
    modelId: selection.modelId,
    alias: selection.alias,
    harnessId: selection.harnessId,
    harnessLabel: "Codex harness",
    backendProfileId: selection.backendProfileId,
    backendProfileName: selection.backendProfileDisplayName,
    backendConfigurationRevision: 5,
    providerLabel: "Team gateway",
    source: "custom",
    routeTerms: [],
    reasoningEffort: "high",
    reasoningOptions: ["high"],
    selectable: true,
    unavailableReason: null,
    selection,
    continuationIdentity: continuationIdentityForSelection(
      selection,
      "opaque-team-route-5",
      true,
    ),
    compatibility: {
      state: "verified",
      allowsModelSwitchWithinSession: false,
    },
    rowCompatibility: null,
    providerId: "codex",
    providerReady: true,
  };
}

describe("model chooser active route", () => {
  it("exposes navigated model cells and separate favorite controls to the combobox", async () => {
    const routes = [catalogRoute(0), catalogRoute(1)];
    const select = vi.fn();
    render(<ModelChooser routes={routes} selectedRoute={routes[0]!} onSelect={select} />);
    fireEvent.click(screen.getByRole("button", { name: /Choose model/u }));
    const search = await screen.findByRole("combobox", { name: "Search models" });
    const grid = screen.getByRole("grid", { name: "Model results" });
    expect(search).toHaveAttribute("aria-expanded", "true");
    expect(search).toHaveAttribute("aria-haspopup", "grid");
    expect(search).toHaveAttribute("aria-controls", grid.id);
    expect(grid).toHaveAttribute("aria-rowcount", "2");
    await waitFor(() => expect(search).toHaveFocus());
    fireEvent.keyDown(search, { key: "ArrowDown" });
    const active = document.getElementById(search.getAttribute("aria-activedescendant")!)!;
    expect(active).toHaveAttribute("role", "gridcell");
    expect(active).toHaveAttribute("aria-selected", "true");
    expect(active).toHaveTextContent("Team Model 1");
    expect(grid.querySelectorAll('[aria-selected="true"]')).toHaveLength(1);
    const favorite = active.closest('[role="row"]')!.querySelector<HTMLButtonElement>(".model-chooser-row-favorite")!;
    expect(active.contains(favorite)).toBe(false);
    expect(favorite.closest('[role="gridcell"]')).not.toBe(active);
    fireEvent.click(favorite);
    expect(select).not.toHaveBeenCalled();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(select).toHaveBeenCalledWith(expect.objectContaining({ key: routes[1]!.key }));
  });

  it("repositions an open chooser after empty-thread centering without a resize and cleans up", async () => {
    const pendingFrames = new Map<number, FrameRequestCallback>();
    let nextFrame = 0;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      pendingFrames.set(++nextFrame, callback);
      return nextFrame;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      pendingFrames.delete(id);
    });
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1440);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(920);
    const resizeDisconnect = vi.spyOn(ResizeObserver.prototype, "disconnect");
    const mutationDisconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    const originalBounds = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const workspace = this.closest(".chat-workspace");
      const triggerTop = workspace?.classList.contains("is-empty-thread") ? 453.53125 : 831;
      if (this.classList.contains("chat-workspace")) return new DOMRect(100, 67, 1000, 844);
      if (this.classList.contains("selected-model-chip")) return new DOMRect(400, triggerTop, 160, 30);
      if (this.classList.contains("model-chooser-palette")) {
        const [x = 0, y = 0] = this.style.translate.match(/-?\d+(?:\.\d+)?/gu)?.map(Number) ?? [];
        return new DOMRect(400 + x, triggerTop - 9 - 242.625 + y, 320, 242.625);
      }
      return originalBounds.call(this);
    });
    const route = currentRoute();
    const view = render(<div className="chat-workspace"><div className="composer">
      <ModelChooser routes={[route]} selectedRoute={route} onSelect={vi.fn()} />
    </div></div>);
    try {
      const workspace = view.container.querySelector(".chat-workspace")!;
      fireEvent.click(screen.getByRole("button", { name: /Choose model/u }));
      const chooser = await screen.findByRole("dialog", { name: "Choose model" });
      Object.defineProperties(chooser, {
        clientHeight: { configurable: true, value: 241 },
        scrollHeight: { configurable: true, value: 241 },
      });
      await waitFor(() => expect(chooser).toHaveAttribute("data-popover-vertical", "above"));
      expect(chooser.style.maxHeight).toBe("752px");
      expect(screen.getByRole("combobox")).toHaveFocus();

      // Every observed box keeps its size. Only the workspace class changes,
      // as when detailLoading clears and the empty thread centers the composer.
      workspace.classList.add("is-empty-thread");
      await waitFor(() => expect(pendingFrames.size).toBe(1));
      const scheduledFrame = [...pendingFrames.keys()];
      window.dispatchEvent(new Event("resize"));
      expect([...pendingFrames.keys()]).toEqual(scheduledFrame);
      for (const [id, callback] of pendingFrames) {
        pendingFrames.delete(id);
        callback(16);
      }
      expect(chooser).toHaveAttribute("data-popover-vertical", "below");
      // The space below runs from the whole-pixel top edge (488) to the
      // padded workspace bottom (903), so a chooser filling it stays inside.
      expect(chooser.style.maxHeight).toBe("415px");
      expect(chooser.getBoundingClientRect().top).toBe(488);
      expect(screen.getByRole("combobox")).toHaveFocus();
      expect(pendingFrames.size).toBe(0);

      workspace.classList.remove("is-empty-thread");
      await waitFor(() => expect(pendingFrames.size).toBe(1));
      const placementFrame = [...pendingFrames.keys()][0]!;
      fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
      expect(screen.queryByRole("dialog", { name: "Choose model" })).not.toBeInTheDocument();
      expect(pendingFrames.has(placementFrame)).toBe(false);
      // Closing intentionally queues trigger-focus restoration separately.
      for (const [id, callback] of pendingFrames) {
        pendingFrames.delete(id);
        callback(32);
      }
      expect(pendingFrames.size).toBe(0);
      expect(resizeDisconnect).toHaveBeenCalled();
      expect(mutationDisconnect).toHaveBeenCalled();
      expect(screen.getByRole("button", { name: /Choose model/u })).toHaveFocus();
      workspace.classList.add("is-empty-thread");
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(pendingFrames.size).toBe(0);
    } finally {
      view.unmount();
      vi.restoreAllMocks();
    }
  });

  it("shows only sources with usable models and responds to availability changes", async () => {
    const current = currentRoute();
    const unavailable: ComposerModelRoute = {
      ...catalogRoute(1),
      backendProfileId: "custom:disabled",
      backendProfileName: "Disabled gateway",
      selectable: false,
      unavailableReason: "This backend is disabled.",
    };
    const onSelect = vi.fn();
    const view = render(<ModelChooser routes={[current, unavailable]}
      selectedRoute={current} onSelect={onSelect} />);
    const trigger = screen.getByRole("button", { name: /Choose model/u });
    fireEvent.click(trigger);
    await screen.findByRole("button", { name: /^Team gateway, custom backend /u });
    expect(screen.queryByRole("button", { name: /^Disabled gateway, custom backend /u }))
      .not.toBeInTheDocument();

    const ready = { ...unavailable, selectable: true, unavailableReason: null };
    view.rerender(<ModelChooser routes={[current, ready]}
      selectedRoute={current} onSelect={onSelect} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Disabled gateway, custom backend /u }));
    expect(screen.getByRole("grid", { name: "Model results" })).toHaveTextContent("Team Model 1");

    view.rerender(<ModelChooser routes={[{ ...current, providerReady: false }, unavailable]}
      selectedRoute={current} onSelect={onSelect} />);
    await waitFor(() => expect(screen.getByRole("toolbar", { name: "Model sources filters" })
      .querySelectorAll("button")).toHaveLength(0));
    // Unavailable choices do not erase the current conversation's identity.
    expect(trigger).toHaveAccessibleName(/Team Alpha/u);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("restores the starred access, mode, effort and speed after reopening from another configuration", async () => {
    const selection = providerNativeModelSelection({ providerId: "codex", modelId: "team-alpha",
      reasoningEffort: "high", providerOptions: { fastMode: "priority" } });
    const fastRoute: ComposerModelRoute = { ...currentRoute(),
      backendProfileId: selection.backendProfileId, selection,
      supportsNativeFastModeControl: true, responseSpeed: "Fast",
      continuationIdentity: continuationIdentityForSelection(selection),
    };
    const initial = render(<ModelChooser routes={[fastRoute]} selectedRoute={fastRoute}
      configuration={{ accessMode: "full", interactionMode: "plan", fastMode: true }} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Choose model/u }));
    fireEvent.click(screen.getByRole("button", { name: /Add Team Alpha .* to favorites/u }));
    initial.unmount();

    const normalRoute: ComposerModelRoute = { ...fastRoute, responseSpeed: "Standard",
      selection: { ...selection, providerOptions: {}, reasoningEffort: null }, reasoningEffort: null };
    const onSelect = vi.fn();
    render(<ModelChooser routes={[normalRoute]} selectedRoute={normalRoute}
      configuration={{ accessMode: "supervised", interactionMode: "build", fastMode: false }} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: /Choose model/u }));
    const option = screen.getByTitle("Team Alpha").closest("button")!;
    expect(option).toHaveTextContent("Full access");
    expect(option).toHaveTextContent("Plan");
    expect(option).not.toHaveAttribute("aria-current", "true");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    await waitFor(() => expect(onSelect).toHaveBeenCalledOnce());
    expect(onSelect.mock.calls[0]![0]).toMatchObject({
      configuration: { accessMode: "full", interactionMode: "plan", fastMode: true },
      selection: { reasoningEffort: "high", providerOptions: { fastMode: "priority" } },
      continuationIdentity: { performanceModeIdentity: "fast:priority" },
    });
  });

  it("saves a model combination with a star that fills once it is a favorite", () => {
    const route = currentRoute();
    render(<ModelChooser routes={[route]} selectedRoute={route}
      configuration={{ accessMode: "supervised", interactionMode: "build" }} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Choose model/u }));
    const add = screen.getByRole("button", { name: /^Add Team Alpha on .+ to favorites$/u });
    expect(add).toHaveAttribute("aria-pressed", "false");
    expect(add.querySelector("svg.lucide-star")).toHaveAttribute("fill", "none");
    fireEvent.click(add);
    const remove = screen.getByRole("button", { name: /^Remove Team Alpha on .+ from favorites$/u });
    expect(remove).toHaveAttribute("aria-pressed", "true");
    expect(remove.querySelector("svg.lucide-star")).toHaveAttribute("fill", "currentColor");
    expect(screen.getByRole("button", { name: /^Favorites, 1 model/u }).querySelector("svg.lucide-star")).not.toBeNull();
  });

  it("applies a starred profile shortcut from the provider source after the current configuration changes", async () => {
    const route = currentRoute();
    const initial = render(<ModelChooser routes={[route]} selectedRoute={route}
      configuration={{ accessMode: "full", interactionMode: "plan" }} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Choose model/u }));
    fireEvent.click(screen.getByRole("button", { name: /Add Team Alpha .* to favorites/u }));
    initial.unmount();

    const onSelect = vi.fn();
    render(<ModelChooser routes={[route]} selectedRoute={route}
      configuration={{ accessMode: "supervised", interactionMode: "build" }} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: /Choose model/u }));
    fireEvent.click(await screen.findByRole("button", { name: /^Team gateway, custom backend /u }));
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "1", code: "Digit1", ctrlKey: true });

    await waitFor(() => expect(onSelect).toHaveBeenCalledOnce());
    expect(onSelect.mock.calls[0]![0]).toMatchObject({
      configuration: { accessMode: "full", interactionMode: "plan" },
      selection: { reasoningEffort: "high" },
    });
    expect(screen.queryByRole("dialog", { name: "Choose model" })).not.toBeInTheDocument();
  });

  beforeEach(() => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: storage(),
    });
  });

  afterEach(() => {
    if (localStorageDescriptor) {
      Object.defineProperty(window, "localStorage", localStorageDescriptor);
    } else {
      Reflect.deleteProperty(window, "localStorage");
    }
  });

  it("does not mark the current revision active for a stale selection", () => {
    const route = currentRoute();
    const staleSelection = {
      ...route,
      key: "stale-team-alpha",
      backendConfigurationRevision: 4,
      selectable: false,
      unavailableReason: "This saved model route is no longer available.",
    } satisfies ModelSearchRoute;
    render(
      <ModelChooser
        routes={[route]}
        selectedRoute={staleSelection}
        onSelect={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Choose model/u }));

    const result = screen.getByRole("grid", { name: "Model results" })
      .querySelector(".model-chooser-row-option");
    expect(result).not.toBeNull();
    expect(result).not.toHaveAttribute("aria-current");
    expect(screen.queryByText("Active model")).not.toBeInTheDocument();
  });

  it("restores trigger focus after an acknowledged selection re-enables it", async () => {
    const route = currentRoute();
    const acknowledgement = deferred();

    function PendingSelectionChooser() {
      const [disabled, setDisabled] = useState(false);
      return (
        <ModelChooser
          routes={[route]}
          selectedRoute={route}
          disabled={disabled}
          onSelect={() => {
            setDisabled(true);
            void acknowledgement.promise.then(() => setDisabled(false));
          }}
        />
      );
    }

    render(<PendingSelectionChooser />);
    const trigger = screen.getByRole("button", { name: /Choose model/u });
    fireEvent.click(trigger);
    const result = screen.getByRole("grid", { name: "Model results" })
      .querySelector(".model-chooser-row-option");
    if (!result) throw new Error("Expected a model result action.");
    fireEvent.click(result);

    expect(screen.queryByRole("dialog", { name: "Choose model" }))
      .not.toBeInTheDocument();
    expect(trigger).toBeDisabled();
    expect(trigger).not.toHaveFocus();

    await act(async () => acknowledgement.resolve());

    await waitFor(() => expect(trigger).toBeEnabled());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("leaves focus where the user moved it before the trigger re-enables", async () => {
    const route = currentRoute();
    const acknowledgement = deferred();

    function PendingSelectionChooser() {
      const [disabled, setDisabled] = useState(false);
      return (
        <>
          <ModelChooser
            routes={[route]}
            selectedRoute={route}
            disabled={disabled}
            onSelect={() => {
              setDisabled(true);
              void acknowledgement.promise.then(() => setDisabled(false));
            }}
          />
          <input aria-label="Search commands" />
        </>
      );
    }

    render(<PendingSelectionChooser />);
    const trigger = screen.getByRole("button", { name: /Choose model/u });
    fireEvent.click(trigger);
    const result = screen.getByRole("grid", { name: "Model results" })
      .querySelector(".model-chooser-row-option");
    if (!result) throw new Error("Expected a model result action.");
    fireEvent.click(result);
    const elsewhere = screen.getByRole("textbox", { name: "Search commands" });
    act(() => elsewhere.focus());

    await act(async () => acknowledgement.resolve());

    await waitFor(() => expect(trigger).toBeEnabled());
    await act(async () => new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined))));
    expect(elsewhere).toHaveFocus();
    expect(trigger).not.toHaveFocus();
  });

  it("returns focus to the trigger when an outside click only focuses a non-interactive container", async () => {
    const route = currentRoute();
    render(
      <>
        <ModelChooser routes={[route]} selectedRoute={route} onSelect={() => undefined} />
        <div tabIndex={-1} data-testid="outside-container">Header</div>
      </>,
    );
    const trigger = screen.getByRole("button", { name: /Choose model/u });
    fireEvent.click(trigger);
    expect(screen.getByRole("grid", { name: "Model results" })).toBeInTheDocument();
    const container = screen.getByTestId("outside-container");
    fireEvent.pointerDown(container);
    act(() => container.focus());
    await act(async () => new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined))));
    expect(trigger).toHaveFocus();
  });

  it("windows a 750-route catalog without rebuilding every route key", async () => {
    let routeKeyReads = 0;
    const routes = Array.from({ length: 750 }, (_, index) =>
      catalogRoute(index));
    for (const route of routes) {
      const key = route.key;
      Object.defineProperty(route, "key", {
        get() { routeKeyReads += 1; return key; },
      });
    }
    render(
      <ModelChooser
        routes={routes}
        selectedRoute={routes[0]!}
        onSelect={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Choose model/u }));

    const resultList = screen.getByRole("grid", { name: "Model results" });
    await waitFor(() => {
      expect(resultList.querySelectorAll(":scope > li").length)
        .toBeGreaterThan(0);
    });
    const results = resultList.querySelectorAll(":scope > li");
    expect(results.length).toBeLessThanOrEqual(24);
    expect(results.length).toBeLessThan(750);
    expect(document.querySelector(".model-chooser-favorite-actions"))
      .toBeNull();
    const first = results[0]!;
    expect(first).toHaveAttribute("aria-rowindex", "1");
    expect(resultList).toHaveAttribute("aria-rowcount", "750");
    expect(first.querySelectorAll(".model-chooser-row-option"))
      .toHaveLength(1);
    expect(first.querySelectorAll("button")).toHaveLength(2);
    expect(first.querySelectorAll(".model-chooser-row-favorite"))
      .toHaveLength(1);

    const search = await screen.findByRole("combobox", { name: "Search models" });
    routeKeyReads = 0;
    fireEvent.keyDown(search, { key: "End" });
    await waitFor(() => {
      const activeId = search.getAttribute("aria-activedescendant");
      expect(activeId).not.toBeNull();
      expect(document.getElementById(activeId!)).toHaveTextContent(
        "Team Model 749",
      );
    });
    expect(routeKeyReads).toBeLessThan(routes.length);
    expect(resultList.querySelectorAll(":scope > li").length)
      .toBeLessThanOrEqual(24);

    fireEvent.keyDown(search, { key: "Home" });
    await waitFor(() => {
      const activeId = search.getAttribute("aria-activedescendant");
      expect(document.getElementById(activeId!)).toHaveTextContent(
        "Team Model 0",
      );
    });

    const favorite = resultList.querySelector<HTMLButtonElement>(
      ".model-chooser-row-favorite",
    )!;
    favorite.focus();
    fireEvent.click(favorite);
    expect(favorite).toHaveFocus();
    expect(favorite).toHaveAttribute("aria-pressed", "true");
  });

  it("preserves keyboard navigation across equivalent route refreshes", async () => {
    const routes = Array.from({ length: 120 }, (_, index) =>
      catalogRoute(index));
    const selectedRoute = routes[0]!;
    const rendered = render(
      <ModelChooser
        routes={routes}
        selectedRoute={selectedRoute}
        onSelect={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Choose model/u }));
    const search = await screen.findByRole("combobox", { name: "Search models" });
    fireEvent.change(search, { target: { value: "Team Model" } });
    fireEvent.keyDown(search, { key: "End" });
    await waitFor(() => {
      const activeId = search.getAttribute("aria-activedescendant");
      expect(activeId).not.toBeNull();
      expect(document.getElementById(activeId!)).toHaveTextContent(
        "Team Model 119",
      );
    });

    rendered.rerender(
      <ModelChooser
        routes={routes.map((route) => ({ ...route }))}
        selectedRoute={{ ...selectedRoute }}
        onSelect={vi.fn()}
      />,
    );

    await waitFor(() => {
      const activeId = search.getAttribute("aria-activedescendant");
      expect(activeId).not.toBeNull();
      expect(document.getElementById(activeId!)).toHaveTextContent(
        "Team Model 119",
      );
    });
  });

  it("offers only models whose provider can run, keeping the active route", () => {
    const ready = currentRoute();
    const unreadyBase = currentRoute();
    const unreadySelection = {
      ...unreadyBase.selection,
      modelId: "unready-model",
      alias: "Unready Model",
    };
    const unready: ComposerModelRoute = {
      ...unreadyBase,
      key: "unready-route",
      displayName: "Unready Model",
      modelId: "unready-model",
      alias: "Unready Model",
      selection: unreadySelection,
      providerReady: false,
    };

    const rendered = render(
      <ModelChooser
        routes={[ready, unready]}
        selectedRoute={ready}
        onSelect={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Choose model/u }));

    expect(screen.getByTitle("Team Alpha")).toBeInTheDocument();
    expect(screen.queryByTitle("Unready Model")).toBeNull();
    rendered.unmount();

    render(
      <ModelChooser
        routes={[ready, unready]}
        selectedRoute={unready}
        onSelect={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Choose model/u }));

    expect(screen.getByTitle("Unready Model")).toBeInTheDocument();
  });

  it("shows the prefetched source list when the lazy chooser first commits", async () => {
    vi.resetModules();
    const { ModelChooser: FreshModelChooser } = await import("../../src/renderer/src/components/ModelChooser");
    const { prefetchFrequentSurfaces } = await import("../../src/renderer/src/components/lazySurfaceLoaders");
    const current = currentRoute();
    await act(async () => {
      void prefetchFrequentSurfaces();
      await vi.dynamicImportSettled();
    });
    render(<FreshModelChooser routes={[current]} selectedRoute={current} onSelect={vi.fn()} />);

    act(() => { fireEvent.click(screen.getByRole("button", { name: /Choose model/u })); });

    await screen.findByRole("dialog", { name: "Choose model" });
    expect(screen.getByRole("toolbar", { name: "Model sources filters" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Model sources" })).not.toHaveAttribute("aria-busy");
  });
});
