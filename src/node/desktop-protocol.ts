import { z } from "zod";
import { PROVIDER_IDS } from "../shared/provider.js";
import { MAX_PROVIDER_HOST_TOOL_IMAGE_BYTES, MAX_PROVIDER_HOST_TOOL_RESULT_BYTES } from "../shared/provider-host-tools.js";

const id = z.string().uuid();
const observationId = id.describe("Use the newest observationId once.");
const ref = z.string().regex(/^e[1-9]\d{0,2}$/u).describe("A control in that observation.");
const pixel = z.number().int().min(0).max(2047);
const point = z.strictObject({ x: pixel, y: pixel });
const pid = z.number().int().positive().max(0x7fffffff).optional();
const scope = z.enum(["desktop", "window"]);
const access = { scope: scope.optional(), control: z.boolean().optional() };
const selector = z.strictObject({
  pid, title: z.string().min(1).max(200).optional(), display: z.number().int().min(1).max(32).optional(),
  panel: z.enum(["left", "right"]).optional(),
})
  .refine((value) => !value.title || value.pid !== undefined);
const button = z.enum(["left", "right", "middle"]).optional();
const modifiers = z.array(z.enum(["Ctrl", "Alt", "Shift", "Meta"])).max(4)
  .refine((keys) => new Set(keys).size === keys.length).optional();
const ticks = z.number().int().min(-100).max(100).optional();
const key = z.string().max(48)
  .regex(/^(?:(?:Ctrl|Alt|Shift|Meta)\+){0,4}(?:[!-~]|Enter|Tab|Space|Escape|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)|F(?:[1-9]|1[0-2])|Meta)$/u)
  .refine((value) => {
    const parts = value.split("+");
    const key = parts.pop()?.toLowerCase();
    return new Set(parts).size === parts.length && !(parts.includes("Ctrl") && parts.includes("Shift") && (key === "u" || key === "y"));
  });

export const desktopInputs = {
  windows: z.strictObject({ pid, ...access }),
  observe: selector.safeExtend(access),
  click: z.strictObject({ observationId, ref: ref.optional(), point: point.optional(), button, count: z.number().int().min(1).max(3).optional(), modifiers })
    .refine(({ ref, point, button, count, modifiers }) => ref ? !point && !button && !count && !modifiers : !!point),
  move: z.strictObject({ observationId, point }),
  drag: z.strictObject({ observationId, start: point, end: point, button, modifiers }),
  type: z.strictObject({ observationId, ref: ref.optional(), text: z.string().min(1).max(1000).refine((value) => !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) }),
  keypress: z.strictObject({ observationId, key }),
  scroll: z.strictObject({ observationId, ref: ref.optional(), point: point.optional(), dx: ticks, dy: ticks })
    .refine(({ ref, point, dx, dy }) => ref ? !point && dx === undefined && dy === undefined : !!point && !!(dx || dy)),
  stop: z.strictObject({}),
};

const viewOnly = z.literal(true).optional();
const windows = z.strictObject({ kind: z.literal("windows"), pid, viewOnly });
const observe = selector.safeExtend({ kind: z.literal("observe"), viewOnly });

export const desktopStart = z.strictObject({
  kind: z.literal("start"), control: z.boolean(), images: z.boolean(), provider: z.enum(PROVIDER_IDS),
  scope, fullAccess: z.boolean(), initial: z.discriminatedUnion("kind", [windows, observe]),
}).refine(({ scope, fullAccess, initial }) => scope === "desktop" || ((initial.kind === "windows" || (!initial.display && !initial.panel))
  && (fullAccess || (initial.kind === "observe" && initial.pid === undefined))));

export const desktopStep = z.discriminatedUnion("kind", [
  windows, observe,
  desktopInputs.click.safeExtend({ kind: z.literal("click") }),
  desktopInputs.move.extend({ kind: z.literal("move") }),
  desktopInputs.drag.extend({ kind: z.literal("drag") }),
  desktopInputs.type.extend({ kind: z.literal("type") }),
  desktopInputs.keypress.extend({ kind: z.literal("keypress") }),
  desktopInputs.scroll.safeExtend({ kind: z.literal("scroll") }),
]);

const action = z.discriminatedUnion("kind", [desktopStart, ...desktopStep.options]);

const owner = z.strictObject({ projectId: id, conversationId: id, runId: id, turnId: id, sessionId: id });

export const desktopEventSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("runtime.desktop-request"), requestId: id, owner, action }),
  z.strictObject({ type: z.literal("runtime.desktop-close"), owner }),
]);

export const desktopErrors = {
  denied: "The user declined computer use. Do not ask again this turn.",
  stopped: "Computer use ended. Do not repeat the action or ask again this turn.",
  unavailable: "Computer use is unavailable. Check desktop accessibility permissions and screen recording access.",
  shortcut: "Ctrl+Shift+U is unavailable. Free this Stop shortcut and start another turn.",
  busy: "Another computer use request is active. Wait for it to finish.",
  window: "No single window could be selected. Check the pid and exact title with inertia_desktop_windows. If activation is blocked or the grant is view-only, ask the user to bring it to the front.",
  pinned: "This turn is already sharing one window. Use inertia_desktop_observe without a selector to refresh it.",
  scope: "The sharing scope is fixed for this turn. Desktop gestures require desktop scope.",
  display: "That display is unavailable. Use inertia_desktop_windows to list displays.",
  expired: "Computer use expired. Do not repeat the action.",
  changed: "The active window changed. Sharing stopped without switching to another window.",
  stale: "The observation is stale. Use inertia_desktop_observe to check the screen before acting.",
  unverified: "Input was sent but its result could not be verified. Use inertia_desktop_observe to check. Do not repeat the action.",
  target: "No single supported control matches. Observe again and use an available reference.",
  protected: "This control or window is protected. Leave this step to the user.",
  incomplete: "The window could not be inspected safely. No observation was shared.",
  uncertain: "The action may have reached the app. Sharing stopped. Verify the result with the user and never replay it automatically.",
} as const;

export const desktopResultSchema = z.discriminatedUnion("ok", [
  z.strictObject({
    ok: z.literal(true),
    text: z.string().max(MAX_PROVIDER_HOST_TOOL_RESULT_BYTES).refine((value) => Buffer.byteLength(value) <= MAX_PROVIDER_HOST_TOOL_RESULT_BYTES),
    image: z.string().min(32).max(4 * Math.ceil(MAX_PROVIDER_HOST_TOOL_IMAGE_BYTES / 3))
      .refine((value) => (value.startsWith("iVBORw0KGgo") || value.startsWith("/9j/"))
        && value.length % 4 === 0 && !/[^a-zA-Z0-9+/]/u.test(value.replace(/={1,2}$/u, ""))
        && Buffer.byteLength(value, "base64") <= MAX_PROVIDER_HOST_TOOL_IMAGE_BYTES).optional(),
  }),
  z.strictObject({ ok: z.literal(false), code: z.enum(Object.keys(desktopErrors) as (keyof typeof desktopErrors)[]) }),
]);
const endReason = z.enum(["stopped", "changed", "expired", "unavailable"]);
export const desktopReplySchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("runtime.desktop-result"), requestId: id, result: desktopResultSchema }),
  z.strictObject({ type: z.literal("runtime.desktop-ended"), owner, code: endReason }),
]);

export type DesktopOwner = z.infer<typeof owner>;
export type DesktopAction = z.infer<typeof action>;
export type DesktopStart = Extract<DesktopAction, { kind: "start" }>;
export type DesktopInput = Exclude<DesktopAction, { kind: "start" | "observe" | "windows" }>;
export type DesktopResult = z.infer<typeof desktopResultSchema>;
export type DesktopEvent = z.infer<typeof desktopEventSchema>;
export type DesktopReply = z.infer<typeof desktopReplySchema>;
export type DesktopEndReason = z.infer<typeof endReason>;
export type DesktopEnd = (owner: DesktopOwner, code: DesktopEndReason) => void;

export function desktopProviderName(provider: DesktopStart["provider"]): string {
  return provider === "opencode" ? "OpenCode" : provider[0]!.toUpperCase() + provider.slice(1);
}

export function desktopSessionEnded(result: DesktopResult): boolean {
  return !result.ok && !["scope", "display", "window", "pinned", "stale", "unverified", "target", "protected", "busy"].includes(result.code);
}

export interface DesktopBridge {
  onEnded?(notify: DesktopEnd): void;
  perform(owner: DesktopOwner, action: DesktopAction, signal: AbortSignal): Promise<DesktopResult>;
  close(owner: DesktopOwner): void;
}

export function sameDesktopOwner(a: DesktopOwner, b: DesktopOwner): boolean {
  return a.sessionId === b.sessionId && a.runId === b.runId && a.turnId === b.turnId
    && a.conversationId === b.conversationId && a.projectId === b.projectId;
}
