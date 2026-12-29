import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { minimapGeometry, TimelineMinimap } from "../../src/renderer/src/components/response-timeline/minimap";

const markers = Array.from({ length: 600 }, (_, index) => ({
  timelineIndex: index * 2,
  id: "turn-" + index,
  number: index + 1,
  label: "Request " + index,
  summary: index ? null : "Summary",
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("conversation index", () => {
  it.each([
    [0, 0, 0, false], [18, 0, 8, false], [45, 0, 8, false], [46, 32, 14, false],
    [47.5, 32, 15, true], [48, 32, 16, true], [70, 32, 38, true], [400, 32, 40, true],
  ] as const)("fits a %i px gutter without covering a message", (gutter, left, width, persistent) => {
    const geometry = minimapGeometry(gutter, 850, 22);
    expect(geometry).toEqual({ left, width, persistent, height: 168, strips: 22 });
    expect(geometry.left + geometry.width).toBeLessThanOrEqual(gutter);
  });

  it("groups long histories to the available height and preserves eight pixel spacing on short ones", () => {
    expect(minimapGeometry(80, 736, 600)).toMatchObject({ height: 500, strips: 101 });
    expect(minimapGeometry(80, 736, 2)).toMatchObject({ height: 8, strips: 2 });
    expect(minimapGeometry(80, 200, 600)).toMatchObject({ height: 64, strips: 13 });
  });

  it("tracks the pointer across the whole rail, shows one preview, and jumps to an unsampled request", () => {
    const intent = vi.fn();
    const jump = vi.fn();
    render(<TimelineMinimap markers={markers} visibleStart={3} visibleEnd={6}
      onNavigationIntent={intent} onNavigate={jump} />);
    const track = screen.getByRole("button", { name: "Go to turn 2: Request 1" });
    vi.spyOn(track, "getBoundingClientRect").mockReturnValue(new DOMRect(32, 50, 40, 72));
    const preview = () => document.querySelector(".timeline-minimap-preview");
    expect(track).not.toHaveAttribute("title");
    expect(document.querySelectorAll(".timeline-minimap-strip")).toHaveLength(13);
    fireEvent.mouseMove(track, { clientY: 51 });
    expect(preview()).toHaveAttribute("data-turn", "1");
    expect(preview()).toHaveAttribute("aria-hidden", "true");
    expect(preview()).toHaveTextContent("Request 0Summary");
    fireEvent.mouseMove(track, { clientY: 86 });
    expect(preview()).toHaveAttribute("data-turn", "301");
    expect(document.querySelectorAll(".timeline-minimap-preview")).toHaveLength(1);
    fireEvent.click(track, { detail: 1, clientY: 86 });
    expect(intent).toHaveBeenCalledBefore(jump);
    expect(jump).toHaveBeenCalledWith(600);
    expect(preview()).toHaveAttribute("data-turn", "301");
    fireEvent.mouseDown(track, { button: 0 });
    fireEvent.mouseMove(track, { buttons: 1, clientY: 120 });
    expect(preview()).toHaveAttribute("data-turn", "600");
    fireEvent.mouseLeave(track);
    fireEvent.mouseMove(track, { buttons: 1, clientY: 56 });
    expect(preview()).toBeNull();
  });

  it("steps through individual requests by keyboard, clamps, dismisses and keeps focus during scroll", () => {
    const jump = vi.fn();
    const view = render(<TimelineMinimap markers={markers} visibleStart={0} visibleEnd={0} onNavigate={jump} />);
    const track = screen.getByRole("button", { name: /Go to turn/ });
    act(() => track.focus());
    fireEvent.keyDown(track, { key: "Home" });
    fireEvent.keyDown(track, { key: "ArrowUp" });
    expect(track).toHaveAccessibleName("Go to turn 1: Request 0");
    fireEvent.keyDown(track, { key: "ArrowDown" });
    expect(track).toHaveAccessibleName("Go to turn 2: Request 1");
    view.rerender(<TimelineMinimap markers={markers} visibleStart={50} visibleEnd={199} onNavigate={jump} />);
    expect(track).toHaveFocus();
    expect(document.querySelectorAll('[data-in-view="true"]').length).toBeGreaterThan(1);
    fireEvent.click(track);
    expect(jump).toHaveBeenCalledWith(2);
    expect(track).toHaveAccessibleName("Go to turn 2: Request 1");
    fireEvent.keyDown(track, { key: "ArrowDown" });
    expect(track).toHaveAccessibleName("Go to turn 3: Request 2");
    fireEvent.keyDown(track, { key: "End" });
    fireEvent.keyDown(track, { key: "ArrowDown" });
    expect(track).toHaveAccessibleName("Go to turn 600: Request 599");
    expect(fireEvent.keyDown(track, { key: "Escape" })).toBe(false);
    expect(document.querySelector(".timeline-minimap-preview")).toBeNull();
    expect(track).toHaveAccessibleName("Go to turn 26: Request 25");
    expect(jump).toHaveBeenCalledOnce();
  });

  it("lights a partial reply but steps from the first visible request in a short chat", async () => {
    const jump = vi.fn();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("message-scroll")) return new DOMRect(0, 0, 840, 620);
      if (this.dataset.prompt) return new DOMRect(120, Number(this.dataset.prompt), 720, 48);
      if (this.dataset.row) return new DOMRect(120, Number(this.dataset.row), 720, 600);
      return new DOMRect(120, 0, 720, 620);
    });
    render(<div className="message-scroll">
      <div className="response-timeline">
        <TimelineMinimap markers={markers.slice(0, 2).map((mark, timelineIndex) => ({ ...mark, timelineIndex }))}
          onNavigate={jump} />
        {[-450, 150].map((top) => <div key={top} data-row={top} className="response-static-item">
          <div className="response-turn"><div data-turn-jump-target="request" data-prompt={top} /></div>
        </div>)}
      </div>
    </div>);
    await waitFor(() => expect(document.querySelectorAll('[data-in-view="true"]')).toHaveLength(2));
    expect(screen.getByRole("button", { name: /Go to turn 2/ })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous turn" }));
    expect(jump).toHaveBeenCalledWith(0);
    expect(screen.getByRole("button", { name: "Next turn" })).toBeDisabled();
  });

  it("steps from the first visible turn and disables the controls at the boundaries", () => {
    const jump = vi.fn();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return new DOMRect(this.classList.contains("message-scroll") ? 0 : 135, 0, 720, 700);
    });
    const pane = (start: number) => <div className="message-scroll">
      <div className="response-timeline">
        <TimelineMinimap markers={markers} visibleStart={start} visibleEnd={start + 1} onNavigate={jump} />
      </div>
    </div>;
    const view = render(pane(0));
    const previous = screen.getByRole("button", { name: "Previous turn" });
    const next = screen.getByRole("button", { name: "Next turn" });
    expect(previous).toBeDisabled();
    fireEvent.click(next);
    expect(jump).toHaveBeenLastCalledWith(2);
    view.rerender(pane(16));
    fireEvent.click(previous);
    expect(jump).toHaveBeenLastCalledWith(14);
    view.rerender(pane(1198));
    expect(next).toBeDisabled();
  });
});
