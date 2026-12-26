import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { acpStopReasonMessage } from "./acp-stop-reasons";
import { parseAcpSessionNotificationOrIgnoredCommands } from "./acp-command-advertisement";
import { validAcpJsonRpcEnvelope, type AcpNegotiatedSessionUpdates } from "./acp-json-rpc";
import { Transform, type TransformCallback } from "node:stream";

import {
  sanitizeProviderActivityDetail,
  sanitizeProviderFailureSummary,
} from "./activity-detail";
import type { ProviderRunFailure } from "./contracts";
import type { ProviderRunEventBudget } from "./io";
import { acpResumeStep, acpSessionUnavailable } from "./session-unavailable";
import { clipCodeUnits } from "../../shared/code-units";

export const KIMI_ACP_NEGOTIATED_UPDATES: AcpNegotiatedSessionUpdates = { notices: true };

const MAX_ERROR_DETAIL_CHARS = 1024 * 1024;
const MAX_TECHNICAL_DETAIL_CHARS = 16 * 1024;
const MAX_STOP_REASON_CHARS = 160;

export class BoundedKimiJsonLineTransform extends Transform {
  private decoder = new TextDecoder("utf-8", { fatal: true });
  private decodedParts: string[] = [];
  private pendingBytes = 0;

  constructor(
    private readonly maxLineBytes: number,
    private readonly eventBudget: ProviderRunEventBudget,
    private readonly negotiated: AcpNegotiatedSessionUpdates = {},
  ) {
    super();
  }

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: TransformCallback,
  ): void {
    try {
      let offset = 0;
      let newline: number;
      while ((newline = chunk.indexOf(0x0a, offset)) >= 0) {
        this.appendFragment(chunk.subarray(offset, newline));
        this.finishLine();
        offset = newline + 1;
      }
      this.appendFragment(chunk.subarray(offset));
      callback();
    } catch (error) {
      callback(error as Error);
    }
  }

  override _flush(callback: TransformCallback): void {
    try {
      if (this.pendingBytes > 0) this.finishLine();
      callback();
    } catch (error) {
      callback(error as Error);
    }
  }

  private appendFragment(fragment: Buffer): void {
    if (fragment.byteLength === 0) return;
    const nextBytes = this.pendingBytes + fragment.byteLength;
    if (nextBytes > this.maxLineBytes) {
      throw new Error("Kimi ACP sent an oversized JSON-RPC frame.");
    }
    const decoded = this.decoder.decode(fragment, { stream: true });
    if (decoded) this.decodedParts.push(decoded);
    this.pendingBytes = nextBytes;
  }

  private finishLine(): void {
    const trailing = this.decoder.decode();
    if (trailing) this.decodedParts.push(trailing);
    const line = this.decodedParts.join("");
    const lineBytes = this.pendingBytes;
    this.decoder = new TextDecoder("utf-8", { fatal: true });
    this.decodedParts = [];
    this.pendingBytes = 0;
    this.eventBudget.observeBytes(lineBytes);
    if (line.trim().length === 0) return;
    const parsed: unknown = JSON.parse(line);
    if (!validAcpJsonRpcEnvelope(parsed)) {
      throw new Error("Kimi ACP sent a malformed JSON-RPC frame.");
    }
    if ((parsed as { method?: unknown }).method === "session/update") {
      parseAcpSessionNotificationOrIgnoredCommands((parsed as { params?: unknown }).params, this.negotiated);
    }
    this.push(`${line}\n`);
  }
}

export async function observeKimiProcessExit(
  child: ChildProcessWithoutNullStreams,
  waitMs = 50,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off("exit", finish);
      resolve();
    };
    child.once("exit", finish);
    const timer = setTimeout(finish, waitMs);
    timer.unref();
    if (child.exitCode !== null || child.signalCode !== null) finish();
  });
}

export function kimiSpawnFailure(
  error: unknown,
  workspaceRoot: string,
): ProviderRunFailure {
  const detail = kimiErrorDetail(error, "Kimi ACP could not be started.");
  const technicalDetail = sanitizeProviderActivityDetail(detail, {
    workspaceRoot,
    maxChars: MAX_TECHNICAL_DETAIL_CHARS,
  }) ?? undefined;
  return {
    reason: "process-exit",
    message: "Kimi ACP could not be started.",
    phase: "spawn",
    terminalEvent: "process/spawn",
    ...(technicalDetail ? { technicalDetail } : {}),
  };
}

export function kimiStopFailure(stopReason: string): ProviderRunFailure {
  const safeStopReason = clipCodeUnits(stopReason, MAX_STOP_REASON_CHARS);
  return {
    reason: "provider-error",
    message: acpStopReasonMessage("Kimi Code", safeStopReason),
    technicalDetail: `Stop reason: ${safeStopReason}`,
    phase: "turn",
    terminalEvent: `session/prompt:${safeStopReason}`,
  };
}

interface KimiRuntimeFailureContext {
  child: ChildProcessWithoutNullStreams;
  processError?: Error;
  wireError?: Error;
  diagnostic: string;
  phase: string;
  terminalEvent: string;
  workspaceRoot: string;
}

export function kimiRuntimeFailure(
  error: unknown,
  context: KimiRuntimeFailureContext,
): ProviderRunFailure {
  const detail = [
    kimiErrorDetail(error, "Kimi ACP stopped unexpectedly."),
    context.wireError
      ? kimiErrorDetail(context.wireError, "Kimi ACP wire error.")
      : "",
    context.processError
      ? kimiErrorDetail(context.processError, "Kimi ACP process error.")
      : "",
    context.diagnostic,
  ].filter(Boolean).join("\n");
  const isAuth = /auth_required|not authenticated|authentication required|login required|unauthorized/iu
    .test(detail);
  const unsupportedTerminalAuth = /advertised terminal authentication without client terminal support/iu
    .test(detail);
  const invalidTerminalAuth = /unsupported or invalid terminal authentication descriptor/iu.test(detail);
  const reason: ProviderRunFailure["reason"] = unsupportedTerminalAuth || invalidTerminalAuth
    ? "provider-error"
    : isAuth
    ? "provider-error"
    : /oversized|bounded (?:approval|input|tool activity|event|protocol)|safety limit|more than \d+ input options/iu.test(detail)
      ? "protocol-overflow"
      : /malformed|unexpected token|json-rpc frame|protocol version|not kimi code|invalid .* identity|invalid utf|not valid.*utf-?8|did not return a session id/iu.test(detail)
        ? "malformed-protocol"
        : /timed out|timeout|deadline|stopped responding/iu.test(detail)
          ? "rpc-timeout"
          : context.child.signalCode
            ? "process-signal"
            : context.child.exitCode !== null || context.processError
              ? "process-exit"
              : /stream (?:was )?closed|connection (?:was )?closed|transport|end of (?:file|stream)|\beof\b|epipe|econnreset|broken pipe/iu.test(detail)
                ? "transport-closed"
                : "provider-error";
  const message = unsupportedTerminalAuth
    ? "Kimi ACP advertised unsupported terminal authentication."
    : invalidTerminalAuth
    ? "Kimi ACP returned an unsupported or invalid terminal authentication descriptor."
    : isAuth
    ? "Kimi Code is not authenticated. Connect Kimi Code in provider settings, then try again."
    : reason === "protocol-overflow"
      ? "Kimi ACP exceeded Inertia's bounded protocol limits."
      : reason === "malformed-protocol"
        ? "Kimi ACP returned a malformed protocol message."
        : reason === "rpc-timeout"
          ? "Kimi ACP stopped responding."
          : reason === "transport-closed"
            ? "The Kimi ACP connection closed before the turn completed."
            : reason === "process-signal" || reason === "process-exit"
              ? "Kimi ACP stopped before the turn completed."
              : sanitizeProviderFailureSummary(
                  detail,
                  "Kimi ACP stopped unexpectedly.",
                  { workspaceRoot: context.workspaceRoot },
                );
  const technicalDetail = sanitizeProviderActivityDetail(detail, {
    workspaceRoot: context.workspaceRoot,
    maxChars: MAX_TECHNICAL_DETAIL_CHARS,
  }) ?? undefined;
  const phase = isAuth ? "auth" : context.phase;
  const terminalEvent = isAuth
    ? context.terminalEvent
    : reason === "protocol-overflow" || reason === "malformed-protocol"
      ? "transport/frame"
      : reason === "transport-closed"
        ? "transport/closed"
        : reason === "process-exit" || reason === "process-signal"
          ? "process/exit"
          : context.terminalEvent;
  return {
    reason,
    message,
    phase,
    terminalEvent,
    ...(technicalDetail && technicalDetail !== message
      ? { technicalDetail }
      : {}),
    ...(!isAuth && acpSessionUnavailable(context.terminalEvent, kimiErrorDetail(error, ""))
      ? { sessionUnavailable: true as const }
      : {}),
    ...(!isAuth && reason === "provider-error" && acpResumeStep(context.terminalEvent)
      ? { resumeRejected: true as const }
      : {}),
  };
}

export function kimiErrorDetail(error: unknown, fallback: string): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && !seen.has(current); depth += 1) {
    seen.add(current);
    if (current instanceof Error) {
      if (current.name && current.name !== "Error") parts.push(current.name);
      if (current.message) parts.push(current.message);
      current = current.cause;
      continue;
    }
    if (typeof current === "string") {
      parts.push(current);
      break;
    }
    const record = objectValue(current);
    if (!record) break;
    for (const key of ["name", "code", "message", "data"] as const) {
      const value = record[key];
      if (typeof value === "string" && value) parts.push(`${key}: ${value}`);
    }
    current = record.cause;
  }
  return clipCodeUnits(parts.join("\n") || fallback, MAX_ERROR_DETAIL_CHARS);
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}
