import { desktopEventSchema, desktopReplySchema, type DesktopEvent, type DesktopReply } from "./desktop-protocol";
import { parseRuntimeAgentBrowserEvent, parseRuntimeAgentBrowserResult, type RuntimeAgentBrowserEvent, type RuntimeAgentBrowserResult } from "./runtime-agent-browser-protocol";
import { parseRuntimeAgentSecretCommand, parseRuntimeAgentSecretEvent, type RuntimeAgentSecretCommand, type RuntimeAgentSecretEvent } from "./runtime-agent-secret-protocol";
import { parseRuntimeEditorCommand, parseRuntimeEditorEvent, type RuntimeEditorContextEvent, type RuntimeEditorContextQuery } from "./runtime-editor-protocol";
import { parseRuntimeHtmlRenderEvent, parseRuntimeHtmlRenderReadCommand, type RuntimeHtmlRenderEvent, type RuntimeHtmlRenderReadCommand } from "./runtime-html-render-protocol";
import { parseRuntimeIssueEvidenceRequest, parseRuntimeIssueEvidenceResult, type RuntimeIssueEvidenceRequest, type RuntimeIssueEvidenceResult } from "./runtime-issue-evidence-protocol";

export type RuntimeFeatureWorkerCommand =
  | DesktopReply
  | RuntimeAgentBrowserResult
  | RuntimeIssueEvidenceResult
  | RuntimeHtmlRenderReadCommand
  | RuntimeAgentSecretCommand
  | RuntimeEditorContextQuery;

export type RuntimeFeatureWorkerEvent =
  | DesktopEvent
  | RuntimeAgentBrowserEvent
  | RuntimeIssueEvidenceRequest
  | RuntimeHtmlRenderEvent
  | RuntimeAgentSecretEvent
  | RuntimeEditorContextEvent;

export function parseRuntimeFeatureWorkerCommand(value: { type?: unknown }): RuntimeFeatureWorkerCommand | null {
  if (value.type === "runtime.desktop-result" || value.type === "runtime.desktop-ended") return desktopReplySchema.safeParse(value).data ?? null;
  const browserResult = parseRuntimeAgentBrowserResult(value);
  if (browserResult) return browserResult;
  if (value.type === "runtime.issue-evidence-result") return parseRuntimeIssueEvidenceResult(value);
  if (value.type === "runtime.read-html-render") return parseRuntimeHtmlRenderReadCommand(value);
  if (value.type === "runtime.agent-secret-deliver" || value.type === "runtime.agent-secret-reconcile") return parseRuntimeAgentSecretCommand(value);
  if (value.type === "runtime.editor-context") return parseRuntimeEditorCommand(value);
  return null;
}

export function parseRuntimeFeatureWorkerEvent(value: { type?: unknown }): RuntimeFeatureWorkerEvent | null {
  if (value.type === "runtime.desktop-request" || value.type === "runtime.desktop-close") return desktopEventSchema.safeParse(value).data ?? null;
  const browserEvent = parseRuntimeAgentBrowserEvent(value);
  if (browserEvent) return browserEvent;
  if (value.type === "runtime.issue-evidence-request") return parseRuntimeIssueEvidenceRequest(value);
  return parseRuntimeHtmlRenderEvent(value)
    ?? parseRuntimeAgentSecretEvent(value)
    ?? parseRuntimeEditorEvent(value);
}
