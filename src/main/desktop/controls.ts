import type { Element } from "@crowecawcaw/xa11y";
import { containsDesktopCredential } from "../../node/credential-redaction.js";
import type { DesktopInput } from "../../node/desktop-protocol.js";
import { PREVIEW_AGENT_NAME_WORD_SOURCE, PREVIEW_AGENT_SENSITIVE_NAME_SOURCE } from "../../shared/preview-agent-sensitive-fields.js";
import type { SnapshotRect } from "../../shared/snapshots.js";
import { protectedField } from "../snapshot-accessibility.js";
import type { DesktopTarget } from "./target.js";

const sensitive = new RegExp(PREVIEW_AGENT_SENSITIVE_NAME_SOURCE, "u");
const words = new RegExp(PREVIEW_AGENT_NAME_WORD_SOURCE, "gu");
const navigation = /^(?:back|previous|next|preview|more|details|help|search|filter|sort|expand|collapse|show more|show less|zoom in|zoom out)$/iu;

type Operation = "press" | "select" | "toggle" | "expand" | "collapse" | "focus" | "setValue" | "scrollIntoView";

export interface Control {
  element: Element;
  ref: string;
  op: Operation;
  bounds: SnapshotRect;
  label: string;
  focused: boolean;
  state: string;
  parent?: Control;
}

export interface DesktopTree {
  nodes: object[];
  controls: Control[];
  masks: SnapshotRect[];
  truncated: boolean;
  hiddenFocus: boolean;
  protectedFocus: boolean;
  protectedBounds: SnapshotRect[];
  unavailable?: true;
}

export interface FieldWrite {
  element: Element;
  text: string;
  replace: boolean;
}

export async function verifyField(tree?: DesktopTree, write?: FieldWrite) {
  if (!tree || !write) return;
  for (const { element, op } of tree.controls) {
    if (op !== "setValue" || !await write.element.sameAs(element).catch(() => false)) continue;
    if (write.replace) return { valueMatched: element.value === write.text };
    if (element.value != null && write.element.value != null) return { fieldChanged: element.value !== write.element.value };
    return;
  }
}

function sensitiveControl(element: Element): boolean {
  if (element.password || /password|secure/iu.test(element.role + " " + String(element.raw.ax_subrole ?? element.raw.atspi_role ?? ""))) return true;
  if (element.value && (element.value.length > 65_536 || containsDesktopCredential(element.value))) return true;
  return [element.name, element.stableId, element.placeholder, element.description].some((value) => value && (value.length > 1200
    || containsDesktopCredential(value)
    || sensitive.test((value.match(words) ?? []).join(" ").toLowerCase())));
}

function operation(element: Element, inFrame: boolean): Operation | undefined {
  if (!element.enabled) return;
  if (!element.visible) return element.hiddenReason === "scrolled_out" ? "scrollIntoView" : undefined;
  const actions = element.actions;
  if (!inFrame) return actions.includes("scroll_into_view") ? "scrollIntoView" : undefined;
  if (element.editable && /^(?:text_field|text_area|search_field|entry)$/u.test(element.role)) return "setValue";
  if (element.expanded && actions.includes("collapse")) return "collapse";
  if (!element.expanded && actions.includes("expand")) return "expand";
  if (actions.includes("toggle")) return "toggle";
  if (actions.includes("select") || (["row", "list_item"].includes(element.role) && "AXSelected" in element.raw)) return "select";
  if (actions.includes("press")) return "press";
  if (element.focusable && actions.includes("focus") && element.role !== "web_area") return "focus";
  return;
}

export async function inspectControls(target: DesktopTarget, width: number, height: number, images: boolean, desktop = false): Promise<DesktopTree> {
  const { frame, element: root } = target;
  const entries: { node: object; cost: number; control: boolean }[] = [];
  const controls: Control[] = [];
  const ancestors: (Control | undefined)[] = [];
  let protectedDepth = Infinity;
  const masks: SnapshotRect[] = [];
  const protectedBounds: SnapshotRect[] = [];
  let protectedFocus = false;
  let truncated = false;
  let hiddenFocus = false;
  let unresolvedFocusDepth = -1;
  let budget = 28_000;
  const capture = await root.capture({ maxDepth: 40, maxNodes: 4096, timeout: 3000 });
  if (capture.vanished) throw new Error("unstable");
  if (!capture.nodes.length || Object.values(capture.truncated).some(Boolean)) throw new Error("Incomplete window.");
  let maskedDepth = Infinity;
  for (const { element, depth, childrenTruncated, errors } of capture.nodes) {
    if (errors.some(({ error }) => error?.name === "ElementStaleError")) throw new Error("unstable");
    if (childrenTruncated || errors.length) throw new Error("Incomplete window.");
    if (depth === 0) continue;
    if (depth <= maskedDepth) maskedDepth = Infinity;
    if (depth <= unresolvedFocusDepth) {
      hiddenFocus = true;
      unresolvedFocusDepth = -1;
    }
    const parent = ancestors[depth - 1];
    ancestors[depth] = parent;
    if (depth <= protectedDepth) protectedDepth = Infinity;
    const secret = depth > protectedDepth || sensitiveControl(element);
    if (secret) protectedDepth = Math.min(protectedDepth, depth);
    if (secret && element.focused) protectedFocus = true;
    const descendant = depth > maskedDepth;
    const mask = descendant || secret || protectedField(element);
    const rect = element.bounds;
    if (rect && (!Object.values(rect).every(Number.isFinite) || rect.width < 0 || rect.height < 0)) throw new Error("Invalid bounds.");
    if (mask) {
      maskedDepth = Math.min(maskedDepth, depth);
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        if (element.focused) hiddenFocus = true;
        if (images && element.visible && !descendant) throw new Error("Unlocated private field.");
        continue;
      }
      masks.push(rect);
      if (secret) protectedBounds.push(rect);
    }
    if (descendant || secret || (mask && !element.editable && element.role !== "combo_box")) {
      if (element.focused) hiddenFocus = true;
      continue;
    }
    const name = element.name ?? "";
    const privateName = mask && (element.value == null
      ? name !== element.raw.uia_name && name !== element.raw.ax_title
      : !!element.value && name.toLowerCase().includes(element.value.toLowerCase()));
    const label = privateName ? ""
      : name.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, 180);
    const bounds = rect && {
      x: Math.round((rect.x - frame.x) * width / frame.width), y: Math.round((rect.y - frame.y) * height / frame.height),
      width: Math.round(rect.width * width / frame.width), height: Math.round(rect.height * height / frame.height),
    };
    const inFrame = !!bounds && bounds.x < width && bounds.y < height && bounds.x + bounds.width > 0 && bounds.y + bounds.height > 0;
    const op = operation(element, inFrame);
    const actionable = op && bounds && bounds.width > 0 && bounds.height > 0 && element.pid === target.pid;
    if (element.focused) unresolvedFocusDepth = actionable && op !== "scrollIntoView" && element.focusable ? -1 : depth;
    if (!actionable && (!label || !element.visible)) continue;
    const ref = "e" + (controls.length + 1);
    const node = {
      role: element.role.slice(0, 60), ...(label ? { label } : {}), ...(mask ? { redacted: true } : {}),
      ...(actionable ? { ref, action: op, bounds } : {}), ...(element.focused ? { focused: true } : {}),
      ...(element.checked ? { checked: element.checked } : {}), ...(element.selected ? { selected: true } : {}),
      ...(element.expanded != null ? { expanded: element.expanded } : {}),
      ...(!element.enabled ? { disabled: true } : {}),
    };
    const state = JSON.stringify(node);
    const cost = Buffer.byteLength(state) + 1;
    if (budget < cost || controls.length >= 512 || (!actionable && entries.length >= 512)) {
      if (element.focused) hiddenFocus = true;
      truncated = true;
      continue;
    }
    entries.push({ node, cost, control: !!actionable });
    if (actionable) {
      budget -= cost;
      const control = { element, ref, op, bounds, label, focused: element.focused, state, parent };
      ancestors[depth] = control;
      controls.push(control);
    }
  }
  if (!desktop && entries.length === 0) throw new Error("Incomplete window.");
  const nodes: object[] = [];
  let remaining = 512 - controls.length;
  for (const { node, cost, control } of entries) {
    if (!control) {
      if (remaining === 0 || budget < cost) { truncated = true; continue; }
      remaining--;
      budget -= cost;
    }
    nodes.push(node);
  }
  return { nodes, controls, masks, protectedFocus, protectedBounds, truncated, hiddenFocus: hiddenFocus || unresolvedFocusDepth !== -1 };
}

export function contains(bounds: SnapshotRect, point: { x: number; y: number }): boolean {
  return point.x >= bounds.x && point.y >= bounds.y && point.x < bounds.x + bounds.width && point.y < bounds.y + bounds.height;
}

export function desktopAction(tree: DesktopTree, input: DesktopInput, width: number, height: number) {
  if (input.kind === "move" || input.kind === "drag" || (input.kind === "click" && (input.button || input.count || input.modifiers))) return null;
  let op: Operation | undefined;
  let control: Control | undefined;
  if (input.kind === "keypress") {
    if (tree.hiddenFocus || !["Tab", "Shift+Tab", "Enter", "Space"].includes(input.key)) return null;
    const focusable = tree.controls.filter((item) => item.op !== "scrollIntoView" && item.element.focusable);
    const index = focusable.findIndex((item) => item.focused);
    if (index >= 0 && focusable.some((item, i) => i !== index && item.focused)) return null;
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
    control = matches.at(-1);
    let ancestor = control?.parent;
    for (let i = matches.length - 2; i >= 0; i--) {
      while (ancestor && matches[i] !== ancestor) ancestor = ancestor.parent;
      if (!ancestor) return null;
      ancestor = ancestor.parent;
    }
  } else {
    control = tree.controls.find(({ ref }) => ref === input.ref);
  }
  if (!control) return null;
  if (input.kind === "type" && control.op !== "setValue") return null;
  if (input.kind === "scroll") {
    if (control.op !== "scrollIntoView" && !control.element.actions.includes("scroll_into_view")) return null;
    op = "scrollIntoView";
  }
  else if (control.op === "scrollIntoView") return null;
  if (input.kind === "click" && control.op === "setValue") {
    if (!control.element.focusable) return null;
    op = "focus";
  }
  const method = op ?? control.op;
  const { element, label } = control;
  const confirm = (method === "press" || method === "toggle" || method === "select") && !navigation.test(label);
  return {
    control, method, confirm,
    run: () => method === "setValue" && input.kind === "type" ? element.setValue(input.text)
      : method !== "setValue" ? element[method]() : Promise.reject(new Error("Missing text.")),
  };
}
