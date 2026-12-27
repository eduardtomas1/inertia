import { fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SplitDropLayer } from "../../src/renderer/src/components/SplitDropLayer";
import {
  currentChatDrag,
  registerChatDropTarget,
  registerChatListDropZone,
  startChatDrag,
  type ChatDragTarget,
} from "../../src/renderer/src/utils/chatDrag";
import type { SplitDropPlan } from "../../src/renderer/src/utils/splitLayout";

function matchMedia(matches: boolean): typeof window.matchMedia {
  return vi.fn((media: string) => ({
    matches,
    media,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function DragSource({
  onClick = () => undefined,
  onStart,
  split,
  list,
}: {
  onClick?: () => void;
  onStart?: () => void;
  split?: boolean;
  list?: boolean;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      onPointerDown={(event) => startChatDrag(
        event,
        { conversationId: "chat-b", title: "Chat B", split, list },
        onStart,
      )}
    >
      Chat B
    </button>
  );
}

function press(element: Element, x = 10, y = 10): void {
  fireEvent.pointerDown(element, {
    button: 0,
    buttons: 1,
    pointerId: 1,
    clientX: x,
    clientY: y,
  });
}

function moveTo(x: number, y: number, buttons = 1): void {
  fireEvent.pointerMove(document, { pointerId: 1, buttons, clientX: x, clientY: y });
}

function release(x: number, y: number): void {
  fireEvent.pointerUp(document, { pointerId: 1, buttons: 0, clientX: x, clientY: y });
}

const insertRight: SplitDropPlan = {
  kind: "insert",
  owner: "secondary",
  target: "primary",
  zone: "right",
};

const target: ChatDragTarget = {
  plan: insertRight,
  left: 500,
  top: 50,
  width: 400,
  height: 400,
};

describe("chat drag", () => {
  let unregister: () => void = () => undefined;

  beforeEach(() => {
    vi.stubGlobal("matchMedia", matchMedia(false));
  });

  afterEach(() => {
    unregister();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps a click that barely moves a click", () => {
    const onClick = vi.fn();
    const drop = vi.fn();
    unregister = registerChatDropTarget({ resolve: () => target, drop });
    render(<DragSource onClick={onClick} />);
    const button = screen.getByRole("button", { name: "Chat B" });

    press(button);
    moveTo(13, 12);
    release(13, 12);
    fireEvent.click(button);

    expect(currentChatDrag()).toBeNull();
    expect(drop).not.toHaveBeenCalled();
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("previews the target past the threshold and drops on release", () => {
    const onClick = vi.fn();
    const onStart = vi.fn();
    const resolve = vi.fn(() => target);
    const drop = vi.fn();
    unregister = registerChatDropTarget({ resolve, drop });
    render(<DragSource onClick={onClick} onStart={onStart} />);
    const button = screen.getByRole("button", { name: "Chat B" });

    press(button);
    moveTo(40, 10);

    expect(currentChatDrag()).toEqual({
      conversationId: "chat-b",
      title: "Chat B",
      x: 40,
      y: 10,
      target,
      inList: false,
    });
    expect(resolve).toHaveBeenCalledWith("chat-b", 40, 10);
    expect(document.documentElement.dataset.chatDrag).toBe("active");
    expect(onStart).toHaveBeenCalledOnce();

    release(40, 10);
    fireEvent.click(button);

    expect(drop).toHaveBeenCalledWith("chat-b", target);
    expect(currentChatDrag()).toBeNull();
    expect(document.documentElement.dataset.chatDrag).toBeUndefined();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("cancels with Escape without dropping", () => {
    const drop = vi.fn();
    unregister = registerChatDropTarget({ resolve: () => target, drop });
    render(<DragSource />);

    press(screen.getByRole("button", { name: "Chat B" }));
    moveTo(60, 30);
    fireEvent.keyDown(window, { key: "Escape" });
    release(60, 30);

    expect(currentChatDrag()).toBeNull();
    expect(drop).not.toHaveBeenCalled();
  });

  it("keeps a drag cancelled with Escape from clicking the row on release", async () => {
    const onClick = vi.fn();
    const drop = vi.fn();
    unregister = registerChatDropTarget({ resolve: () => target, drop });
    render(<DragSource onClick={onClick} />);
    const button = screen.getByRole("button", { name: "Chat B" });

    press(button);
    moveTo(60, 30);
    fireEvent.keyDown(window, { key: "Escape" });
    await new Promise((resolve) => window.setTimeout(resolve, 10));
    moveTo(70, 30);

    expect(currentChatDrag()).toBeNull();
    expect(document.documentElement.dataset.chatDrag).toBeUndefined();

    release(70, 30);
    fireEvent.click(button);

    expect(drop).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("cancels when the button was released outside the window", () => {
    const drop = vi.fn();
    unregister = registerChatDropTarget({ resolve: () => target, drop });
    render(<DragSource />);

    press(screen.getByRole("button", { name: "Chat B" }));
    moveTo(60, 30);
    moveTo(80, 30, 0);
    release(80, 30);

    expect(currentChatDrag()).toBeNull();
    expect(drop).not.toHaveBeenCalled();
  });
});

describe("chat drag over the sidebar list", () => {
  let unregister: Array<() => void> = [];

  function listZone(inside: (x: number) => boolean = (x) => x < 300) {
    const zone = {
      accepts: vi.fn(() => true),
      begin: vi.fn(),
      track: vi.fn((_conversationId: string, x: number) => inside(x)),
      end: vi.fn(),
    };
    unregister.push(registerChatListDropZone(zone));
    return zone;
  }

  beforeEach(() => {
    vi.stubGlobal("matchMedia", matchMedia(false));
  });

  afterEach(() => {
    for (const stop of unregister) stop();
    unregister = [];
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("hands the drag to the list while the pointer is inside it", () => {
    const resolve = vi.fn(() => target);
    const drop = vi.fn();
    unregister.push(registerChatDropTarget({ resolve, drop }));
    const zone = listZone();
    render(<DragSource list />);

    press(screen.getByRole("button", { name: "Chat B" }), 10, 10);
    moveTo(40, 60);

    expect(zone.accepts).toHaveBeenCalledWith("chat-b");
    expect(zone.begin).toHaveBeenCalledWith("chat-b", 10, 10);
    expect(zone.track).toHaveBeenLastCalledWith("chat-b", 40, 60);
    expect(currentChatDrag()).toEqual({
      conversationId: "chat-b",
      title: "Chat B",
      x: 40,
      y: 60,
      target: null,
      inList: true,
    });
    expect(resolve).not.toHaveBeenCalled();

    release(40, 60);

    expect(zone.end).toHaveBeenCalledExactlyOnceWith(true);
    expect(drop).not.toHaveBeenCalled();
  });

  it("returns the drag to the workspace once the pointer leaves the list", () => {
    const drop = vi.fn();
    unregister.push(registerChatDropTarget({ resolve: () => target, drop }));
    const zone = listZone();
    render(<DragSource list />);

    press(screen.getByRole("button", { name: "Chat B" }));
    moveTo(40, 60);
    moveTo(600, 60);

    expect(currentChatDrag()).toMatchObject({ target, inList: false });

    release(600, 60);

    expect(zone.end).toHaveBeenCalledExactlyOnceWith(false);
    expect(drop).toHaveBeenCalledWith("chat-b", target);
  });

  it("ends the list drag without a drop on Escape", () => {
    const zone = listZone();
    render(<DragSource list />);

    press(screen.getByRole("button", { name: "Chat B" }));
    moveTo(40, 60);
    fireEvent.keyDown(window, { key: "Escape" });
    release(40, 60);

    expect(zone.end).toHaveBeenCalledExactlyOnceWith(false);
    expect(currentChatDrag()).toBeNull();
  });

  it("leaves the list alone for a source that did not ask for it", () => {
    const zone = listZone();
    render(<DragSource />);

    press(screen.getByRole("button", { name: "Chat B" }));
    moveTo(40, 60);
    release(40, 60);

    expect(zone.accepts).not.toHaveBeenCalled();
    expect(zone.begin).not.toHaveBeenCalled();
    expect(zone.end).not.toHaveBeenCalled();
  });

  it("does not pick a chat up while the list refuses it", () => {
    const zone = listZone();
    zone.accepts.mockReturnValue(false);
    const onStart = vi.fn();
    render(<DragSource list split={false} onStart={onStart} />);

    press(screen.getByRole("button", { name: "Chat B" }));
    moveTo(40, 60);

    expect(currentChatDrag()).toBeNull();
    expect(onStart).not.toHaveBeenCalled();
    expect(zone.begin).not.toHaveBeenCalled();
    release(40, 60);
  });

  it("keeps a list-only drag away from the workspace target", () => {
    const resolve = vi.fn(() => target);
    const drop = vi.fn();
    unregister.push(registerChatDropTarget({ resolve, drop }));
    listZone();
    render(<DragSource list split={false} />);

    press(screen.getByRole("button", { name: "Chat B" }));
    moveTo(600, 60);
    release(600, 60);

    expect(resolve).not.toHaveBeenCalled();
    expect(drop).not.toHaveBeenCalled();
  });

  it("hides the workspace chip while the list holds the drag", () => {
    listZone();
    function Workspace(): React.JSX.Element {
      const surfaceRef = useRef<HTMLDivElement>(null);
      return (
        <>
          <DragSource list />
          <div ref={surfaceRef} />
          <SplitDropLayer surfaceRef={surfaceRef} planDrop={() => null} onDrop={vi.fn()} />
        </>
      );
    }
    render(<Workspace />);

    press(screen.getByRole("button", { name: "Chat B" }));
    moveTo(40, 60);

    expect(document.querySelector(".chat-drag-chip")).toBeNull();

    moveTo(600, 60);

    expect(document.querySelector(".chat-drag-chip")).toHaveTextContent("Chat B");
    release(600, 60);
  });
});

describe("SplitDropLayer", () => {
  function Workspace({
    planDrop,
    onDrop,
    children,
  }: {
    planDrop: Parameters<typeof SplitDropLayer>[0]["planDrop"];
    onDrop: (conversationId: string, plan: SplitDropPlan) => void;
    children?: React.ReactNode;
  }): React.JSX.Element {
    const surfaceRef = useRef<HTMLDivElement>(null);
    return (
      <>
        <DragSource />
        <div ref={surfaceRef} data-testid="workspace">{children}</div>
        <SplitDropLayer surfaceRef={surfaceRef} planDrop={planDrop} onDrop={onDrop} />
      </>
    );
  }

  beforeEach(() => {
    vi.stubGlobal("matchMedia", matchMedia(false));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function pointAt(element: HTMLElement, rect: DOMRect): void {
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue(rect);
    document.elementFromPoint = vi.fn(() => element);
  }

  it("paints the receiving half with a title chip and drops the planned change", () => {
    const planDrop = vi.fn(() => insertRight);
    const onDrop = vi.fn();
    render(<Workspace planDrop={planDrop} onDrop={onDrop} />);
    pointAt(screen.getByTestId("workspace"), new DOMRect(100, 50, 800, 400));

    press(screen.getByRole("button", { name: "Chat B" }));
    moveTo(880, 250);

    expect(planDrop).toHaveBeenLastCalledWith("chat-b", "primary", ["right", "bottom"]);
    const highlight = document.querySelector<HTMLElement>(".split-drop-highlight");
    expect(highlight).toHaveAttribute("data-split-drop-zone", "right");
    expect(highlight).toHaveAttribute("data-split-drop-action", "insert");
    expect(highlight?.style.left).toBe("500px");
    expect(highlight?.style.width).toBe("400px");
    expect(highlight).toHaveTextContent("");
    expect(document.querySelector(".chat-drag-chip")).toHaveTextContent("Chat B");

    release(880, 250);

    expect(onDrop).toHaveBeenCalledWith("chat-b", insertRight);
    expect(document.querySelector(".split-drop-highlight")).toBeNull();
    expect(document.querySelector(".chat-drag-chip")).toBeNull();
  });

  it("offers no target when the drop would change nothing", () => {
    const onDrop = vi.fn();
    render(<Workspace planDrop={() => null} onDrop={onDrop} />);
    pointAt(screen.getByTestId("workspace"), new DOMRect(100, 50, 800, 400));

    press(screen.getByRole("button", { name: "Chat B" }));
    moveTo(880, 250);

    expect(document.querySelector(".split-drop-highlight")).toBeNull();
    expect(document.querySelector(".chat-drag-chip")).toHaveTextContent("Chat B");

    release(880, 250);

    expect(onDrop).not.toHaveBeenCalled();
  });

  it("targets the pane under the pointer and marks a whole-pane replacement", () => {
    const replace: SplitDropPlan = { kind: "replace", target: "secondary" };
    const planDrop = vi.fn(() => replace);
    const onDrop = vi.fn();
    render(
      <Workspace planDrop={planDrop} onDrop={onDrop}>
        <main className="conversation-split-view">
          <section data-split-pane-owner="primary" />
          <section data-split-pane-owner="secondary"><p>Transcript</p></section>
        </main>
      </Workspace>,
    );
    const secondary = document.querySelector<HTMLElement>('[data-split-pane-owner="secondary"]')!;
    vi.spyOn(secondary, "getBoundingClientRect").mockReturnValue(new DOMRect(500, 50, 400, 400));
    document.elementFromPoint = vi.fn(() => secondary.querySelector("p"));

    press(screen.getByRole("button", { name: "Chat B" }));
    moveTo(880, 250);

    expect(planDrop).toHaveBeenLastCalledWith("chat-b", "secondary", ["right", "bottom"]);
    const highlight = document.querySelector<HTMLElement>(".split-drop-highlight");
    expect(highlight).toHaveAttribute("data-split-drop-action", "replace");
    expect(highlight).not.toHaveAttribute("data-split-drop-zone");
    expect(highlight?.style.left).toBe("500px");
    expect(highlight?.style.width).toBe("400px");
    expect(highlight).toHaveTextContent("Replace chat");

    release(880, 250);

    expect(onDrop).toHaveBeenCalledWith("chat-b", replace);
  });

  it("ignores the gutters between split panes", () => {
    const planDrop = vi.fn(() => insertRight);
    render(
      <Workspace planDrop={planDrop} onDrop={vi.fn()}>
        <main className="conversation-split-view" data-testid="split">
          <section data-split-pane-owner="primary" />
        </main>
      </Workspace>,
    );
    pointAt(screen.getByTestId("split"), new DOMRect(100, 50, 800, 400));

    press(screen.getByRole("button", { name: "Chat B" }));
    moveTo(500, 250);

    expect(planDrop).not.toHaveBeenCalled();
    expect(document.querySelector(".split-drop-highlight")).toBeNull();
    release(500, 250);
  });

  it("ignores pointers that are over something other than the workspace", () => {
    const onDrop = vi.fn();
    render(<Workspace planDrop={() => insertRight} onDrop={onDrop} />);
    pointAt(screen.getByTestId("workspace"), new DOMRect(100, 50, 800, 400));
    document.elementFromPoint = vi.fn(() => document.body);

    press(screen.getByRole("button", { name: "Chat B" }));
    moveTo(880, 250);
    release(880, 250);

    expect(onDrop).not.toHaveBeenCalled();
  });
});
