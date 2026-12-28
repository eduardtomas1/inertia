import type { InputSim } from "@crowecawcaw/xa11y";
import type { DesktopInput } from "../../node/desktop-protocol.js";
import type { SnapshotRect } from "../../shared/snapshots.js";
import { contains, desktopAction, type Control, type DesktopTree } from "./controls.js";
import { sameSurface, surfaceAt, type ScreenWindow } from "./screen-windows.js";

type Point = { x: number; y: number };

export interface ScreenView {
  frame: SnapshotRect;
  width: number;
  height: number;
  windows: ScreenWindow[];
  tree?: DesktopTree;
}

export interface ScreenPrompt {
  label: string;
  text?: string;
  app: string;
  title: string;
}

interface ScreenAction {
  prompt?: ScreenPrompt;
  control?: Control;
  run(): Promise<void>;
}

export function desktopPoint({ frame, width, height }: ScreenView, point: Point): Point {
  if (point.x < 0 || point.x >= width || point.y < 0 || point.y >= height) throw new Error("target");
  return {
    x: frame.x + Math.floor((point.x + 0.5) * frame.width / width),
    y: frame.y + Math.floor((point.y + 0.5) * frame.height / height),
  };
}

export function pointerTargets(view: ScreenView, input: DesktopInput): Point[] {
  if (input.kind === "drag") return [desktopPoint(view, input.start), desktopPoint(view, input.end)];
  return "point" in input && input.point ? [desktopPoint(view, input.point)] : [];
}

export function checkSurfaces(view: ScreenView, windows: ScreenWindow[], input: DesktopInput): void {
  const active = windows.find((w) => w.active);
  if (!sameSurface(view.windows.find((w) => w.active), active)) throw new Error("stale");
  const points = pointerTargets(view, input);
  if (!points.length) {
    if (input.kind === "keypress" && /^(?:Alt\+Tab|Meta(?:\+Tab|\+Space)?)$/u.test(input.key)) return;
    if (!active || active.blocked || view.tree?.protectedFocus) throw new Error("protected");
    if (active.bounds.x >= view.frame.x + view.frame.width || active.bounds.y >= view.frame.y + view.frame.height
      || active.bounds.x + active.bounds.width <= view.frame.x || active.bounds.y + active.bounds.height <= view.frame.y) throw new Error("target");
  }
  for (const point of points) {
    const target = surfaceAt(windows, point);
    if (!sameSurface(surfaceAt(view.windows, point), target)) throw new Error("stale");
    if (target?.blocked || (target === active && view.tree?.protectedBounds.some((bounds) => contains(bounds, point)))) {
      throw new Error("protected");
    }
  }
}

function keys(value: string) {
  const split = value.length === 1 ? -1 : value.lastIndexOf("+", value.length - 2);
  const key = value.slice(split + 1);
  const capital = /^[A-Z]$/u.test(key);
  return { key: capital ? key.toLowerCase() : key, held: split < 0 ? (capital ? ["Shift"] : []) : value.slice(0, split).split("+") };
}

function location(view: ScreenView, point: Point): string {
  const column = Math.floor(point.x * 3 / view.width);
  const row = Math.floor(point.y * 3 / view.height);
  return ["top left", "top center", "top right", "left", "center", "right", "bottom left", "bottom center", "bottom right"][row * 3 + column]!;
}

function gesture(input: Extract<DesktopInput, { kind: "click" | "drag" }>) {
  const verb = input.kind === "drag" ? "drag" : "click";
  const count = input.kind === "click" ? input.count : 1;
  const action = (count === 2 ? "double-" : count === 3 ? "triple-" : "")
    + (input.button && input.button !== "left" ? input.button + "-" : "") + verb;
  return input.modifiers?.length ? [...input.modifiers, action].join("+") : action[0]!.toUpperCase() + action.slice(1);
}

function quote(value: string): string {
  return "“" + (value.length > 130 ? value.slice(0, 129) + "…" : value) + "”";
}

export function screenAction(view: ScreenView, input: DesktopInput, device: InputSim): ScreenAction {
  const { tree, width, height } = view;
  const active = view.windows.find((w) => w.active);
  const prompt = (label: string, window: ScreenWindow | undefined): ScreenPrompt => ({
    label, app: window?.app ?? "", title: window?.title || window?.app || "Desktop",
  });
  if ("ref" in input && input.ref) {
    const action = tree && desktopAction(tree, input, width, height);
    if (!action) throw new Error("target");
    const label = action.control.label ? quote(action.control.label) : "an unlabeled control";
    return { prompt: action.confirm ? prompt("Activate " + label, active) : undefined, control: action.control, run: action.run };
  }
  const focused = tree?.controls.find((c) => c.focused);
  const position = (point: Point) => {
    const { x, y } = desktopPoint(view, point);
    return [x, y];
  };
  switch (input.kind) {
    case "type": {
      const length = Array.from(input.text).length;
      const request = focused?.op === "setValue" && !tree?.hiddenFocus ? undefined
        : { ...prompt("Type " + length + (length === 1 ? " character" : " characters"), active), text: input.text };
      return { prompt: request,
        control: focused, run: () => device.typeText(input.text) };
    }
    case "keypress": {
      const { key, held } = keys(input.key);
      const safe = /^(?:(?:Shift\+)?Tab|Escape|Arrow(?:Up|Down|Left|Right)|Home|End|PageUp|PageDown|Alt\+Tab|Meta(?:\+Tab|\+Space)?)$/u;
      return { prompt: safe.test(input.key) ? undefined : prompt("Press " + input.key, active),
        control: focused, run: () => held.length ? device.chord(key, held) : device.press(key) };
    }
    case "move":
      return { run: () => device.moveTo(position(input.point)) };
    case "drag": {
      const start = surfaceAt(view.windows, desktopPoint(view, input.start));
      const end = surfaceAt(view.windows, desktopPoint(view, input.end));
      const request = prompt(gesture(input) + " from the " + location(view, input.start) + " to the " + location(view, input.end) + " of the screen", start);
      if (start !== end) {
        request.title = (start?.title || start?.app || "Desktop").slice(0, 90) + " → " + (end?.title || end?.app || "Desktop").slice(0, 90);
        request.app = (start?.app || "Desktop").slice(0, 45) + " → " + (end?.app || "Desktop").slice(0, 45);
      }
      return {
        prompt: request,
        run: () => device.drag(position(input.start), position(input.end), { button: input.button, held: input.modifiers, duration: 300 }),
      };
    }
    case "click": {
      const point = input.point!;
      const window = surfaceAt(view.windows, desktopPoint(view, point));
      const action = tree && window === active
        ? desktopAction(tree, { kind: "click", point, observationId: input.observationId }, width, height) : undefined;
      const control = action?.control;
      const plain = (input.button ?? "left") === "left" && (input.count ?? 1) === 1 && !input.modifiers?.length;
      const target = control?.label ? quote(control.label) : "an unlabeled spot near the " + location(view, point) + " of the screen";
      return { prompt: plain && action && !action.confirm ? undefined : prompt(gesture(input) + " " + target, window), control,
        run: () => device.click(position(point), { button: input.button, count: input.count, held: input.modifiers }) };
    }
    case "scroll":
      return { run: () => device.scroll(position(input.point!), input.dx, input.dy) };
  }
}
