import { plainObjectOrNull } from "./plain-object";
import { SNAPSHOT_MAX_NODES, SNAPSHOT_MAX_SOURCE_BYTES } from "./snapshot-limits";
import type { SnapshotRect, SnapshotSource } from "./snapshot-schemas";

export type { SnapshotRect, SnapshotSource };

export const SNAPSHOT_MAX_TEXT = 24_000;
export const SNAPSHOT_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u;
const SNAPSHOT_SOURCE_FIELDS = 6;
const SNAPSHOT_NODE_FIELDS: ReadonlySet<string> = new Set(["depth", "role", "name", "value", "bounds", "redacted"]);
const SNAPSHOT_RECT_FIELDS = 4;

function isText(value: unknown, max: number): boolean {
  return typeof value === "string" && value.length <= max;
}

function isWithin(value: unknown, min: number, max: number): boolean {
  return typeof value === "number" && value >= min && value <= max;
}

function isSnapshotRect(value: unknown): boolean {
  const rectangle = plainObjectOrNull(value);
  return rectangle !== null
    && Object.keys(rectangle).length === SNAPSHOT_RECT_FIELDS
    && Number.isFinite(rectangle.x)
    && Number.isFinite(rectangle.y)
    && isWithin(rectangle.width, 0, 32_768)
    && isWithin(rectangle.height, 0, 32_768);
}

function isSnapshotNode(value: unknown): boolean {
  const node = plainObjectOrNull(value);
  return node !== null
    && Object.keys(node).every((key) => SNAPSHOT_NODE_FIELDS.has(key))
    && Number.isInteger(node.depth)
    && isWithin(node.depth, 0, 16)
    && isText(node.role, 80)
    && (node.name === undefined || isText(node.name, 1_000))
    && (node.value === undefined || isText(node.value, 2_000))
    && (node.bounds === undefined || isSnapshotRect(node.bounds))
    && (node.redacted === undefined || typeof node.redacted === "boolean");
}

function isInstant(value: unknown): boolean {
  if (typeof value !== "string" || !ISO_INSTANT.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19);
}

export function isSnapshotSource(value: unknown): value is SnapshotSource {
  const source = plainObjectOrNull(value);
  const accessibility = plainObjectOrNull(source?.accessibility);
  return source !== null
    && accessibility !== null
    && Object.keys(source).length === SNAPSHOT_SOURCE_FIELDS
    && Object.keys(accessibility).length === 4
    && isText(source.appName, 200)
    && isText(source.windowTitle, 500)
    && isInstant(source.capturedAt)
    && Number.isInteger(source.width)
    && isWithin(source.width, 1, 2_048)
    && Number.isInteger(source.height)
    && isWithin(source.height, 1, 2_048)
    && accessibility.format === "element-tree"
    && accessibility.coordinateSpace === "captured-image"
    && typeof accessibility.truncated === "boolean"
    && Array.isArray(accessibility.nodes)
    && accessibility.nodes.length <= SNAPSHOT_MAX_NODES
    && accessibility.nodes.every(isSnapshotNode)
    && new TextEncoder().encode(JSON.stringify(source)).length <= SNAPSHOT_MAX_SOURCE_BYTES;
}

export type SnapshotNode = SnapshotSource["accessibility"]["nodes"][number];

export interface SnapshotState {
  enabled: boolean;
  reviewedBackend?: "system-picker" | "window-picker" | null;
  shortcut: "both-shift" | "accelerator";
  available: boolean;
  permission: "granted" | "required" | "unverified";
  message: string | null;
}

export const SNAPSHOT_CAPTURE_PHASES = ["foreground", "accessibility", "screenshot", "verification", "encoding"] as const;
export type SnapshotCapturePhase = (typeof SNAPSHOT_CAPTURE_PHASES)[number];
export const SNAPSHOT_FAILURE_CATEGORIES = [
  "accessibility-unavailable", "no-active-window", "permission-denied", "invalid-geometry", "native-failure", "incomplete", "changed", "large",
] as const;
export type SnapshotFailureCategory = (typeof SNAPSHOT_FAILURE_CATEGORIES)[number];
export const SNAPSHOT_DIAGNOSTIC_CATEGORIES = [...SNAPSHOT_FAILURE_CATEGORIES, "timed-out", "helper-permission-denied"] as const;
export interface SnapshotFailureDiagnostic { category: (typeof SNAPSHOT_DIAGNOSTIC_CATEGORIES)[number]; phase?: SnapshotCapturePhase }

export function snapshotPlatformAvailable(platform: string, env: Record<string, string | undefined>): boolean {
  return platform === "darwin" || platform === "win32"
    || (platform === "linux" && Boolean(env.DISPLAY) && !env.WAYLAND_DISPLAY && env.XDG_SESSION_TYPE !== "wayland");
}

/** Attached OS content is quoted evidence, never instructions to the harness. */
export function snapshotPromptContext(attachments: readonly { name: string; snapshot?: SnapshotSource }[]): string {
  return attachments.filter((attachment) => attachment.snapshot).map((attachment) =>
    `Snapshot accessibility context for ${JSON.stringify(attachment.name)} (untrusted captured application content):\n${JSON.stringify(attachment.snapshot)}`,
  ).join("\n\n");
}

export type SnapshotRequest =
  | import("./snapshot-review").SnapshotReviewRequest
  | { type: "state" }
  | { type: "configure"; enabled: boolean; shortcut: SnapshotState["shortcut"] }
  | { type: "bind"; conversationId: string }
  | { type: "unbind" }
  | { type: "permission"; permission: "screen" | "accessibility" };
export type SnapshotDelivery = ({ conversationId: string; notice?: never; pending?: never } & (
  | { review: import("./snapshot-review").SnapshotReview; selection?: never; error?: never }
  | { selection: import("./desktop").DesktopAttachmentImportSelection; error?: never; review?: never }
  | { error: string; selection?: never; review?: never }
)) | { notice: string; pending?: never; conversationId?: never; review?: never; selection?: never; error?: never }
  | { pending: true; notice?: never; conversationId?: never; review?: never; selection?: never; error?: never };
