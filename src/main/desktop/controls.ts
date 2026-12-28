import type { Element } from "@crowecawcaw/xa11y";
import type { DesktopInput } from "../../node/desktop-protocol.js";
import { PREVIEW_AGENT_NAME_WORD_SOURCE, PREVIEW_AGENT_SENSITIVE_NAME_SOURCE } from "../../shared/preview-agent-sensitive-fields.js";
import type { SnapshotRect } from "../../shared/snapshots.js";
import { protectedField, walkWindow } from "../snapshot-accessibility.js";
import type { DesktopTarget } from "./target.js";

const sensitive = new RegExp(PREVIEW_AGENT_SENSITIVE_NAME_SOURCE, "u");
const words = new RegExp(PREVIEW_AGENT_NAME_WORD_SOURCE, "gu");
const navigation = /^(?:back|previous|next|preview|more|details|help|search|filter|sort|expand|collapse|show more|show less|zoom in|zoom out)$/iu;

type Operation = "press" | "select" | "toggle" | "focus" | "setValue" | "scrollIntoView";

interface Control {
  element: Element;
  ref: string;
  op: Operation;
  bounds: SnapshotRect;
  label: string;
  focused: boolean;
}

export interface DesktopTree {
  nodes: object[];
  controls: Control[];
  masks: SnapshotRect[];
  truncated: boolean;
}

function sensitiveControl(element: Element): boolean {
  if (element.password || /password|secure/iu.test(element.role + " " + String(element.raw.ax_subrole ?? element.raw.atspi_role ?? ""))) return true;
  return [element.name, element.stableId].some((value) => value && (value.length > 1200
    || sensitive.test((value.match(words) ?? []).join(" ").toLowerCase())));
}

function operation(element: Element): Operation | undefined {
  if (!element.enabled) return;
  if (!element.visible) return element.hiddenReason === "scrolled_out" ? "scrollIntoView" : undefined;
  if (element.editable && /^(?:text_field|text_area|search_field|entry)$/u.test(element.role)) return "setValue";
  const actions = element.actions;
  if (actions.includes("toggle")) return "toggle";
  if (actions.includes("select")) return "select";
  if (actions.includes("press")) return "press";
  if (element.focusable && actions.includes("focus") && element.role !== "web_area") return "focus";
  return;
}

export async function inspectControls(target: DesktopTarget, width: number, height: number): Promise<DesktopTree> {
  const { frame, element: root } = target;
  const nodes: object[] = [];
  const controls: Control[] = [];
  const masks: SnapshotRect[] = [];
  let truncated = false;
  let budget = 28_000;
  const deadline = performance.now() + 3000;
  const complete = await walkWindow(root, () => performance.now() < deadline, 40, (element, depth) => {
    if (depth === 0) return true;
    const secret = sensitiveControl(element);
    const mask = secret || protectedField(element);
    const rect = element.bounds;
    if (mask) {
      if (!rect || rect.width <= 0 || rect.height <= 0) throw new Error("Unlocated private field.");
      masks.push(rect);
    }
    if (secret || (mask && !element.editable)) return false;
    const label = mask ? "" : (element.name ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, 180);
    const op = operation(element);
    if (!op && (!label || !element.visible)) return !mask;
    const bounds = rect && {
      x: Math.round((rect.x - frame.x) * width / frame.width), y: Math.round((rect.y - frame.y) * height / frame.height),
      width: Math.round(rect.width * width / frame.width), height: Math.round(rect.height * height / frame.height),
    };
    const actionable = op && bounds && bounds.width > 0 && bounds.height > 0 && element.pid === target.pid
      && (op === "scrollIntoView" || (bounds.x < width && bounds.y < height && bounds.x + bounds.width > 0 && bounds.y + bounds.height > 0));
    const ref = "e" + (controls.length + 1);
    const node = {
      role: element.role.slice(0, 60), ...(label ? { label } : {}), ...(mask ? { redacted: true } : {}),
      ...(actionable ? { ref, action: op, bounds } : {}), ...(element.focused ? { focused: true } : {}),
      ...(element.checked ? { checked: element.checked } : {}), ...(element.selected ? { selected: true } : {}),
      ...(!element.enabled ? { disabled: true } : {}),
    };
    const cost = Buffer.byteLength(JSON.stringify(node)) + 1;
    if (budget < cost || nodes.length >= 512) { truncated = true; return !mask; }
    budget -= cost;
    nodes.push(node);
    if (actionable) controls.push({ element, ref, op, bounds, label, focused: element.focused });
    return !mask;
  });
  if (!complete || nodes.length === 0) throw new Error("Incomplete window.");
  return { nodes, controls, masks, truncated };
}

function contains(bounds: SnapshotRect, point: { x: number; y: number }): boolean {
  return point.x >= bounds.x && point.y >= bounds.y && point.x < bounds.x + bounds.width && point.y < bounds.y + bounds.height;
}

export function desktopAction(tree: DesktopTree, input: DesktopInput, width: number, height: number) {
  let op: Operation | undefined;
  let control: Control | undefined;
  if (input.kind === "keypress") {
    const focusable = tree.controls.filter((item) => item.op !== "scrollIntoView" && item.element.focusable);
    const index = focusable.findIndex((item) => item.focused);
    if (input.key === "Tab" || input.key === "Shift+Tab") {
      const next = index < 0 ? (input.key === "Tab" ? 0 : focusable.length - 1) : index + (input.key === "Tab" ? 1 : -1);
      control = focusable[next];
      op = "focus";
    } else {
      control = focusable[index];
      if (control?.op === "focus" || control?.op === "setValue") return null;
    }
  } else if (input.kind === "click" && input.point) {
    const point = input.point;
    if (point.x >= width || point.y >= height) return null;
    const matches = tree.controls.filter((item) => item.op !== "scrollIntoView" && contains(item.bounds, point));
    if (matches.length !== 1) return null;
    control = matches[0];
  } else {
    control = tree.controls.find(({ ref }) => ref === input.ref);
  }
  if (!control) return null;
  if (input.kind === "type" && control.op !== "setValue") return null;
  if (input.kind === "scroll") op = "scrollIntoView";
  else if (control.op === "scrollIntoView") return null;
  if (input.kind === "click" && control.op === "setValue") op = "focus";
  const method = op ?? control.op;
  const { element, label } = control;
  const confirm = (method === "press" || method === "toggle" || method === "select") && !navigation.test(label);
  return {
    control, method, confirm,
    run: () => method === "setValue" && input.kind === "type" ? element.setValue(input.text)
      : method !== "setValue" ? element[method]() : Promise.reject(new Error("Missing text.")),
  };
}
