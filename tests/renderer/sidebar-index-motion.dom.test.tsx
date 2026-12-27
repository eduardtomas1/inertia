import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSidebarIndexMotion } from "../../src/renderer/src/hooks/useSidebarIndexMotion";
import { sidebarWorkLayoutKey } from "../../src/renderer/src/hooks/useSidebarWorkIndex";
import {
  cancelSidebarIndexMotion,
  updateSidebarIndexMotion,
} from "../../src/renderer/src/utils/sidebarIndexMotionRuntime";

const happyDomAnimateDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "animate",
);

function MotionHarness({
  active = true,
  enabled,
  order,
  metadata = "initial",
  visible = true,
}: {
  active?: boolean;
  enabled: boolean;
  order: string[];
  metadata?: string;
  visible?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  useSidebarIndexMotion({
    containerRef,
    enabled,
    layoutKey: sidebarWorkLayoutKey(false, order.map((id) => ({ id }))),
  });
  return (
    <div
      className="app-shell"
      data-document-active={active}
      data-document-visible={visible}
    >
      <div ref={containerRef}>
        {order.map((identity) => (
          <div data-sidebar-motion-id={identity} key={identity}>
            {identity}<span>{metadata}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function animationStub(): Animation {
  return {
    addEventListener: vi.fn(),
    cancel: vi.fn(),
    finished: new Promise<Animation>(() => undefined),
  } as unknown as Animation;
}

function installAnimateStub() {
  const animate = vi.fn<HTMLElement["animate"]>(() => animationStub());
  Object.defineProperty(HTMLElement.prototype, "animate", {
    configurable: true,
    value: animate,
  });
  return animate;
}

beforeEach(() => { vi.spyOn(document, "hasFocus").mockReturnValue(true); });

afterEach(() => {
  vi.restoreAllMocks();
  if (happyDomAnimateDescriptor) {
    Object.defineProperty(
      HTMLElement.prototype,
      "animate",
      happyDomAnimateDescriptor,
    );
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, "animate");
  }
});

describe("sidebar index position motion", () => {
  it("keys layout only to density and ordered row identity", () => {
    const initial = sidebarWorkLayoutKey(false, [
      { id: "thread:alpha" },
      { id: "thread:beta" },
    ]);
    const metadataOnlyUpdate = [
      { id: "thread:alpha", metadata: "updated" },
      { id: "thread:beta", status: "working" },
    ];
    expect(sidebarWorkLayoutKey(false, metadataOnlyUpdate)).toBe(initial);
    expect(sidebarWorkLayoutKey(true, [
      { id: "thread:alpha" },
      { id: "thread:beta" },
    ])).not.toBe(initial);
    expect(sidebarWorkLayoutKey(false, [
      { id: "thread:beta" },
      { id: "thread:alpha" },
    ])).not.toBe(initial);
  });

  it("animates only retained rows that actually move", async () => {
    let viewportShift = 0;
    const getBounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function getBounds(this: HTMLElement) {
        const top = viewportShift + (this.hasAttribute("data-sidebar-motion-id")
          ? [...(this.parentElement?.children ?? [])].indexOf(this) * 48
          : 0);
        return {
          bottom: top + 48,
          height: 48,
          left: 0,
          right: 240,
          top,
          width: 240,
          x: 0,
          y: top,
          toJSON: () => ({}),
        };
      });
    const animate = installAnimateStub();
    const view = render(
      <MotionHarness enabled order={["thread:alpha", "thread:beta"]} />,
    );
    await vi.dynamicImportSettled();
    expect(getBounds).toHaveBeenCalledTimes(3);
    expect(animate).not.toHaveBeenCalled();

    // A scrolled ancestor shifts both the stream and its rows in viewport
    // coordinates. Only the rows' movement within the stream should animate.
    viewportShift = -400;
    view.rerender(
      <MotionHarness enabled order={["thread:beta", "thread:alpha"]} />,
    );

    await vi.dynamicImportSettled();
    expect(animate).toHaveBeenCalledTimes(2);
    expect(animate.mock.calls[0]?.[0]).toEqual([
      { opacity: 0.4, transform: "translate(0px, 40px)" },
      { opacity: 1, transform: "translate(0, 0)" },
    ]);
    expect(animate.mock.calls[1]?.[0]).toEqual([
      { opacity: 0.4, transform: "translate(0px, -40px)" },
      { opacity: 1, transform: "translate(0, 0)" },
    ]);
    expect(animate.mock.calls[0]?.[1]).toMatchObject({
      duration: 200,
      easing: "cubic-bezier(0.25, 1.3, 0.45, 1)",
    });
  });

  it("keeps short moves at their real distance and lets rows that newly join the list fade and rise into place", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function getBounds(this: HTMLElement) {
        const top = this.hasAttribute("data-sidebar-motion-id")
          ? [...(this.parentElement?.children ?? [])].indexOf(this) * 30
          : 0;
        return {
          bottom: top + 30, height: 30, left: 0, right: 240, top, width: 240, x: 0, y: top, toJSON: () => ({}),
        };
      });
    const animate = installAnimateStub();
    const view = render(<MotionHarness enabled order={["thread:alpha", "thread:beta"]} />);
    await vi.dynamicImportSettled();
    expect(animate).not.toHaveBeenCalled();

    view.rerender(<MotionHarness enabled order={["thread:gamma", "thread:alpha", "thread:beta"]} />);
    await vi.dynamicImportSettled();
    expect(animate).toHaveBeenCalledTimes(3);
    const byIdentity = new Map(animate.mock.contexts.map((row, index) => [
      (row as HTMLElement).dataset.sidebarMotionId,
      animate.mock.calls[index],
    ]));
    expect(byIdentity.get("thread:gamma")?.[0]).toEqual([
      { opacity: 0, transform: "translate(0, 6px)" },
      { opacity: 1, transform: "translate(0, 0)" },
    ]);
    expect(byIdentity.get("thread:gamma")?.[1]).toMatchObject({ duration: 200, easing: "cubic-bezier(0.25, 1.3, 0.45, 1)" });
    expect(byIdentity.get("thread:alpha")?.[0]).toEqual([
      { opacity: 0.86, transform: "translate(0px, -30px)" },
      { opacity: 1, transform: "translate(0, 0)" },
    ]);
    expect(byIdentity.get("thread:beta")?.[0]).toEqual([
      { opacity: 0.86, transform: "translate(0px, -30px)" },
      { opacity: 1, transform: "translate(0, 0)" },
    ]);
  });

  it("does not read rectangles again for metadata-only row updates", async () => {
    const getBounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({
        bottom: 48,
        height: 48,
        left: 0,
        right: 240,
        top: 0,
        width: 240,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
    installAnimateStub();
    const view = render(
      <MotionHarness enabled order={["thread:alpha", "thread:beta"]} />,
    );
    await vi.dynamicImportSettled();
    expect(getBounds).toHaveBeenCalledTimes(3);

    view.rerender(
      <MotionHarness
        enabled
        metadata="new elapsed/status metadata"
        order={["thread:alpha", "thread:beta"]}
      />,
    );
    await vi.dynamicImportSettled();
    expect(getBounds).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["reduced motion", false, true],
    ["hidden document", true, false],
  ] as const)("does not animate for %s", async (_label, enabled, visible) => {
    const getBounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function getBounds(this: HTMLElement) {
        const top = [...(this.parentElement?.children ?? [])].indexOf(this) * 48;
        return {
          bottom: top + 48,
          height: 48,
          left: 0,
          right: 240,
          top,
          width: 240,
          x: 0,
          y: top,
          toJSON: () => ({}),
        };
      });
    const animate = installAnimateStub();
    const view = render(
      <MotionHarness enabled={enabled} order={["a", "b"]} visible={visible} />,
    );
    if (enabled) {
      await vi.dynamicImportSettled();
      expect(getBounds).toHaveBeenCalledTimes(3);
    }

    view.rerender(
      <MotionHarness enabled={enabled} order={["b", "a"]} visible={visible} />,
    );
    if (enabled) {
      await vi.dynamicImportSettled();
      expect(getBounds).toHaveBeenCalledTimes(6);
    } else {
      await act(async () => undefined);
    }

    expect(animate).not.toHaveBeenCalled();
  });

  it("skips unfocused layout work and establishes a fresh baseline on focus", async () => {
    vi.mocked(document.hasFocus).mockReturnValue(false);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function getBounds(this: HTMLElement) {
        const top = [...(this.parentElement?.children ?? [])].indexOf(this) * 48;
        return {
          bottom: top + 48,
          height: 48,
          left: 0,
          right: 240,
          top,
          width: 240,
          x: 0,
          y: top,
          toJSON: () => ({}),
        };
      });
    const animate = installAnimateStub();
    const view = render(
      <MotionHarness active={false} enabled order={["a", "b"]} visible />,
    );
    await vi.dynamicImportSettled();
    expect(animate).not.toHaveBeenCalled();

    view.rerender(
      <MotionHarness active={false} enabled order={["b", "a"]} visible />,
    );
    await vi.dynamicImportSettled();
    expect(animate).not.toHaveBeenCalled();
    expect(HTMLElement.prototype.getBoundingClientRect).not.toHaveBeenCalled();
    vi.mocked(document.hasFocus).mockReturnValue(true);
    await act(async () => window.dispatchEvent(new Event("focus")));
    await vi.dynamicImportSettled();
    expect(animate).not.toHaveBeenCalled();
    view.rerender(<MotionHarness enabled order={["a", "b"]} visible />);
    await vi.dynamicImportSettled();
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it("resynchronizes hidden layout changes before visible motion resumes", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function getBounds(this: HTMLElement) {
        const top = [...(this.parentElement?.children ?? [])].indexOf(this) * 48;
        return {
          bottom: top + 48,
          height: 48,
          left: 0,
          right: 240,
          top,
          width: 240,
          x: 0,
          y: top,
          toJSON: () => ({}),
        };
      });
    const animate = installAnimateStub();
    const view = render(<MotionHarness enabled order={["a", "b"]} />);
    await vi.dynamicImportSettled();
    expect(animate).not.toHaveBeenCalled();

    view.rerender(<MotionHarness enabled order={["b", "a"]} visible={false} />);
    await vi.dynamicImportSettled();
    expect(animate).not.toHaveBeenCalled();

    view.rerender(<MotionHarness enabled order={["b", "a"]} visible />);
    await vi.dynamicImportSettled();
    expect(animate).not.toHaveBeenCalled();

    view.rerender(<MotionHarness enabled order={["a", "b"]} visible />);
    await vi.dynamicImportSettled();
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it.each(["reduced motion", "blur", "hidden"] as const)("cancels active position motion on %s", async (reason) => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function getBounds(this: HTMLElement) {
        const top = [...(this.parentElement?.children ?? [])].indexOf(this) * 48;
        return {
          bottom: top + 48,
          height: 48,
          left: 0,
          right: 240,
          top,
          width: 240,
          x: 0,
          y: top,
          toJSON: () => ({}),
        };
      });
    const animation = animationStub();
    const animate = installAnimateStub();
    animate.mockReturnValue(animation);
    const view = render(<MotionHarness enabled order={["a", "b"]} />);
    await vi.dynamicImportSettled();
    expect(animate).not.toHaveBeenCalled();
    view.rerender(<MotionHarness enabled order={["b", "a"]} />);
    await vi.dynamicImportSettled();
    expect(animate).toHaveBeenCalledTimes(2);

    if (reason === "reduced motion") {
      view.rerender(<MotionHarness enabled={false} order={["b", "a"]} />);
    } else if (reason === "blur") {
      vi.mocked(document.hasFocus).mockReturnValue(false);
      await act(async () => window.dispatchEvent(new Event("blur")));
    } else {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    }

    await vi.dynamicImportSettled();
    expect(animation.cancel).toHaveBeenCalledTimes(2);
  });

  it("handles real animation replacement and cancel-all without an unhandled rejection", async () => {
    const shell = document.createElement("div");
    shell.className = "app-shell";
    shell.dataset.documentVisible = "true";
    const container = document.createElement("div");
    const rows = ["a", "b"].map((identity) => {
      const row = document.createElement("div");
      row.dataset.sidebarMotionId = identity;
      container.append(row);
      return row;
    });
    shell.append(container);
    document.body.append(shell);

    const topByIdentity = new Map([
      ["a", 0],
      ["b", 48],
    ]);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function getBounds(this: HTMLElement) {
        const top = this === container
          ? 0
          : topByIdentity.get(this.dataset.sidebarMotionId ?? "") ?? 0;
        return {
          bottom: top + 48,
          height: 48,
          left: 0,
          right: 240,
          top,
          width: 240,
          x: 0,
          y: top,
          toJSON: () => ({}),
        };
      });

    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.prependListener("unhandledRejection", onUnhandledRejection);
    try {
      updateSidebarIndexMotion(container);
      topByIdentity.set("a", 48);
      topByIdentity.set("b", 0);
      updateSidebarIndexMotion(container);

      const replacedAnimations = rows.flatMap((row) => row.getAnimations());
      expect(replacedAnimations).toHaveLength(2);
      expect(replacedAnimations.every(
        (animation) => animation.playState === "running",
      )).toBe(true);

      topByIdentity.set("a", 0);
      topByIdentity.set("b", 48);
      updateSidebarIndexMotion(container);
      expect(replacedAnimations.every(
        (animation) => animation.playState === "idle",
      )).toBe(true);

      const activeAnimations = rows.flatMap((row) => row.getAnimations());
      expect(activeAnimations).toHaveLength(2);
      cancelSidebarIndexMotion(container);
      expect(activeAnimations.every(
        (animation) => animation.playState === "idle",
      )).toBe(true);

      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(unhandledRejections).toEqual([]);
    } finally {
      cancelSidebarIndexMotion(container);
      shell.remove();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      process.removeListener("unhandledRejection", onUnhandledRejection);
    }
  });
});

describe("sidebar index motion inside a scaled list", () => {
  it("measures rows in the list's own coordinates", () => {
    let scale = 1;
    vi.stubGlobal("DOMMatrixReadOnly", class { readonly a = scale; });
    vi.spyOn(window, "getComputedStyle").mockImplementation(() => (
      { transform: scale === 1 ? "none" : `matrix(${scale}, 0, 0, ${scale}, 0, 0)` } as CSSStyleDeclaration
    ));
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function getBounds(this: HTMLElement) {
        const index = this.hasAttribute("data-sidebar-motion-id")
          ? [...(this.parentElement?.children ?? [])].indexOf(this)
          : 0;
        const top = index * 48 * scale;
        return { bottom: top + 48, height: 48, left: 0, right: 240, top, width: 240, x: 0, y: top, toJSON: () => ({}) };
      });
    const animate = installAnimateStub();
    const container = document.createElement("div");
    container.innerHTML = ["a", "b", "c"].map((id) => `<div data-sidebar-motion-id="${id}"></div>`).join("");
    document.body.append(container);
    const identities = new Set(["a", "b", "c"]);

    updateSidebarIndexMotion(container, identities);
    scale = 0.96;
    updateSidebarIndexMotion(container, identities);
    scale = 1;
    updateSidebarIndexMotion(container, identities);
    expect(animate).not.toHaveBeenCalled();

    cancelSidebarIndexMotion(container);
    container.remove();
    vi.unstubAllGlobals();
  });
});

describe("sidebar index motion while rows are still moving", () => {
  const ROW = 30;
  let container: HTMLElement;
  let glides: Map<string, number>;
  let entrances: Map<string, number>;
  let animate: ReturnType<typeof installAnimateStub>;

  const rowOf = (id: string): HTMLElement => container.querySelector<HTMLElement>(`[data-sidebar-motion-id="${id}"]`)!;
  const itemOf = (row: Element): Element => row.closest("[data-item]")!;
  const show = (...ids: string[]): void => {
    for (const id of ids) container.append(itemOf(rowOf(id)));
  };
  const started = (): [string | undefined, unknown][] => animate.mock.contexts.map((row, index) => [
    (row as HTMLElement).dataset.sidebarMotionId,
    (animate.mock.calls[index]![0] as Keyframe[])[0]!.transform,
  ]);

  beforeEach(() => {
    glides = new Map();
    entrances = new Map();
    container = document.createElement("div");
    container.innerHTML = ["a", "b", "c"]
      .map((id) => `<div data-item="${id}"><div><div data-sidebar-motion-id="${id}"></div></div></div>`)
      .join("");
    document.body.append(container);
    vi.stubGlobal("DOMMatrixReadOnly", class {
      readonly a = 1;
      readonly e = 0;
      readonly f: number;
      constructor(transform: string) { this.f = Number(/, (-?[\d.]+)\)$/u.exec(transform)?.[1] ?? 0); }
    });
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
      const { sidebarMotionId, item } = (element as HTMLElement).dataset;
      const glide = glides.get(sidebarMotionId ?? "");
      const entrance = entrances.get(item ?? "");
      return {
        transform: glide === undefined ? "none" : `matrix(1, 0, 0, 1, 0, ${glide})`,
        translate: entrance === undefined ? "none" : `0px ${entrance}px`,
      } as CSSStyleDeclaration;
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function getBounds(this: HTMLElement) {
      const id = this.dataset.sidebarMotionId;
      const top = id === undefined
        ? 0
        : [...container.children].indexOf(itemOf(this)) * ROW + (glides.get(id) ?? 0) + (entrances.get(id) ?? 0);
      return new DOMRect(0, top, 240, ROW);
    });
    animate = installAnimateStub();
    updateSidebarIndexMotion(container);
  });

  afterEach(() => {
    cancelSidebarIndexMotion(container);
    container.remove();
    vi.unstubAllGlobals();
  });

  it("leaves a glide alone when the list changes but its row keeps its place", () => {
    show("b", "a", "c");
    updateSidebarIndexMotion(container);
    expect(started()).toEqual([["b", "translate(0px, 30px)"], ["a", "translate(0px, -30px)"]]);
    const running = animate.mock.results.map(({ value }) => value as Animation);

    glides.set("a", -12).set("b", 12);
    updateSidebarIndexMotion(container);
    glides.clear();
    updateSidebarIndexMotion(container);
    expect(animate).toHaveBeenCalledTimes(2);
    for (const { cancel } of running) expect(cancel).not.toHaveBeenCalled();
  });

  it("turns a row back from where it is seen when its place changes during a glide", () => {
    show("b", "a", "c");
    updateSidebarIndexMotion(container);
    animate.mockClear();

    glides.set("a", -12).set("b", 12);
    show("a", "b", "c");
    updateSidebarIndexMotion(container);
    expect(started()).toEqual([["a", "translate(0px, 18px)"], ["b", "translate(0px, -18px)"]]);
  });

  it("does not take the launch entrance of a row for a change of place", () => {
    entrances.set("a", 1.5).set("b", 4).set("c", 4);
    updateSidebarIndexMotion(container);
    entrances.clear();
    updateSidebarIndexMotion(container);
    expect(animate).not.toHaveBeenCalled();
  });
});
