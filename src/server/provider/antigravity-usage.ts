import { z } from "zod";

import type { UsageWindow } from "../../shared/provider-usage-limits";
import { usageWindowDurationTitle } from "../../shared/usage-window-title";
import { runAntigravityMetadataCommand, type AntigravityCommandOptions } from "./antigravity-command";

const MAX_GROUPS = 16;
const MAX_BUCKETS = 16;
const MAX_WINDOWS = 32;
const MAX_NAME_LENGTH = 80;
const PROCESS_SUBJECT = "Antigravity usage process tree";
const WINDOW_MINUTES: Readonly<Record<string, number>> = { weekly: 10_080, "5h": 300 };
/** Characters that could reorder, hide or break a label. */
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const ISO_TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:\d\d)$/u;

export function antigravityUsageError(): Error {
  // Neither stdout nor stderr belongs in errors: a signed-out or failing CLI
  // can print account details. The Limits panel shows a neutral detail.
  return new Error("Antigravity did not report account quota.");
}

const name = z.string().trim().min(1).max(MAX_NAME_LENGTH).refine((value) => !UNSAFE_TEXT.test(value));
/** Unknown fields are tolerated; only the structure Inertia reads is checked. */
const envelopeSchema = z.object({
  status: z.literal("SUCCESS"),
  command: z.object({
    name: z.literal("usage"),
    data: z.object({ groups: z.array(z.unknown()).max(MAX_GROUPS) }),
  }),
});
const groupSchema = z.object({
  name,
  buckets: z.array(z.unknown()).max(MAX_BUCKETS),
});
const bucketSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u),
  name: name.optional().catch(undefined),
  window: z.string().max(32).optional().catch(undefined),
  disabled: z.boolean().optional(),
  remaining_fraction: z.number().finite().min(0).max(1).optional().catch(undefined),
  reset_time: z.string().max(64).nullable().optional().catch(undefined),
});

/** The provider reports the Unix epoch, or nothing, when no reset is scheduled. */
function resetTime(value: string | null | undefined): string | null {
  if (!value || !ISO_TIMESTAMP.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) && time > 0 ? new Date(time).toISOString() : null;
}

/**
 * Whole percent left, never overstating: some quota left never shows as 0%,
 * and a partly used window never shows as 100%.
 */
export function remainingPercent(fraction: number): number {
  const percent = Math.floor(fraction * 100 + 1e-9);
  if (fraction > 0 && percent === 0) return 1;
  if (fraction < 1 && percent === 100) return 99;
  return percent;
}

function groupKey(groupName: string): string {
  return groupName.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 64);
}

/**
 * Parse `agy usage --json`. The tab-separated `response` text is ignored. A
 * malformed group or bucket is skipped so valid ones still show; an envelope
 * that is not a successful usage report rejects the whole read.
 */
export function parseAntigravityUsage(output: string): UsageWindow[] {
  if (Buffer.byteLength(output, "utf8") > 64 * 1024) throw antigravityUsageError();
  let raw: unknown;
  try { raw = JSON.parse(output.replace(/^\uFEFF/u, "")); } catch { throw antigravityUsageError(); }
  const envelope = envelopeSchema.safeParse(raw);
  if (!envelope.success) throw antigravityUsageError();
  const windows: UsageWindow[] = [];
  const ids = new Set<string>();
  for (const candidate of envelope.data.command.data.groups) {
    const group = groupSchema.safeParse(candidate);
    if (!group.success) continue;
    const key = groupKey(group.data.name);
    if (!key) continue;
    for (const entry of group.data.buckets) {
      const bucket = bucketSchema.safeParse(entry);
      if (!bucket.success) continue;
      const { id, disabled, remaining_fraction: fraction } = bucket.data;
      if (!disabled && fraction === undefined) continue;
      const windowMinutes = WINDOW_MINUTES[bucket.data.window ?? ""] ?? null;
      const period = usageWindowDurationTitle(windowMinutes) ?? bucket.data.name;
      const windowId = `antigravity:${key}:${id}`;
      if (!period || ids.has(windowId)) continue;
      ids.add(windowId);
      windows.push({
        id: windowId,
        // A disabled bucket is not in effect; its reported fraction means nothing.
        label: `${group.data.name} · ${period}${disabled ? " · not in effect" : ""}`,
        remainingPercent: disabled ? null : remainingPercent(fraction!),
        windowMinutes,
        resetsAt: disabled ? null : resetTime(bucket.data.reset_time),
      });
      if (windows.length === MAX_WINDOWS) return windows;
    }
  }
  return windows;
}

/** Account quota only: no prompt, sign-in attempt, update, or workspace access. */
export async function readAntigravityUsage(
  executable: string,
  environment: NodeJS.ProcessEnv,
  cwd: string,
  options: AntigravityCommandOptions = {},
): Promise<UsageWindow[]> {
  return await runAntigravityMetadataCommand(executable, environment, cwd, {
    args: ["usage", "--json"],
    subject: PROCESS_SUBJECT,
    defaultTimeoutMs: 8_000,
    failure: antigravityUsageError,
    parse: parseAntigravityUsage,
  }, options);
}
