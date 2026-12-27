import { snapshotPromptContext } from "../../../shared/snapshots";
import { expandAssistantCitationsForProvider } from "../../../shared/assistant-citations";
import { previewAnnotationPromptContext } from "../../../shared/preview-annotation";
import { previewAnnotationContextLabel } from "../../../shared/preview-annotation-labels";
import { createHash } from "node:crypto";
import {
  realpathSync,
  statSync,
} from "node:fs";
import {
  isAbsolute,
} from "node:path";

import type {
  ChatAttachment,
  InteractionMode,
  MaterializedConversationContext,
  TurnRequestContext,
  TurnSessionRecovery,
} from "../../../shared/contracts";
import { PROVIDER_SLASH_COMMAND_NAME } from "../../../shared/contracts/agent-workflows";
import { MAX_ATTACHMENT_COUNT, MAX_IMAGE_ATTACHMENT_BYTES, MAX_IMAGE_ATTACHMENT_TOTAL_BYTES, chatAttachmentKind } from "../../../shared/attachments";
import { readContainedFileSync } from "../../contained-file-read";
import { INTERNAL_PROVIDER_INSTRUCTIONS_HEADER } from "../../internal-provider-instructions";
import {
  MAX_CONVERSATION_CONTEXT_BLOCKS_PER_PACKET,
  MAX_CONVERSATION_CONTEXT_PACKETS_PER_TURN,
  MAX_CONVERSATION_CONTEXT_TURN_BYTES,
} from "../../../shared/conversation-context";
import { byteLength } from "../../persistence/bounded-message-text";
import type { ConversationContextDelivery } from "../../persistence/conversation-context-transport";
import type { ProviderHistoryResponseItem } from "../../provider/contracts";
import {
  MAX_DOCUMENT_CONTEXT_TOTAL_BYTES,
  type DocumentAttachmentContext,
} from "../attachments/document-attachment-context";
import {
  MAX_TRACKED_GOAL_CONTEXT_BYTES,
  TRACKED_GOAL_CONTEXT_LABEL,
} from "./turn-goal-context";

export const MAX_EXECUTION_CONTEXT_REFERENCES = 32;
export const MAX_EXECUTION_MESSAGE_SEGMENTS = 48;
export const MAX_EXECUTION_PAYLOAD_BYTES = 240 * 1024;
export const MAX_EXECUTION_CONTEXT_BLOB_BYTES = 64 * 1024;

const MAX_VISIBLE_MESSAGE_BYTES = 64 * 1024;
const MAX_INTERNAL_INSTRUCTION_BYTES = 32 * 1024;
const MAX_INDIVIDUAL_INTERNAL_INSTRUCTION_BYTES = 16 * 1024;
const MAX_FILE_SOURCE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_COUNT = MAX_ATTACHMENT_COUNT;
const MAX_IMAGE_BYTES = MAX_IMAGE_ATTACHMENT_BYTES;
const MAX_TOTAL_IMAGE_BYTES = MAX_IMAGE_ATTACHMENT_TOTAL_BYTES;
const SHA256_REFERENCE_PATTERN = /^sha256:([0-9a-f]{64})$/u;
const SESSION_INSTRUCTION_DIGEST_PATTERN = /^[0-9a-f]{64}$/u;
const BUILD_MODE_INSTRUCTION_LABEL = "build-mode";
const CONVERSATION_CONTEXT_BLOCK_OVERHEAD_BYTES = 512;
const EXECUTION_CONTEXT_SECTION_OVERHEAD_BYTES = 256;

export const BUILD_MODE_INSTRUCTION = [
  "Build mode: inspect enough to act safely, then implement and validate.",
  "Keep planning brief; number a plan only when asked, for an ambiguous task, or for staged work.",
  "Before finishing, wait for commands you started; a delegated task's result continues this chat; read it with inertia_get_task_status only when its `next` says so.",
  "Nothing else runs after your final reply; if blocked, say so.",
].join(" ");

export type TurnExecutionContextKind =
  | "attachment"
  | "file"
  | "diff"
  | "terminal"
  | "preview"
  | "review-note";

export interface HiddenProviderInstruction {
  label: string;
  text: string;
}

/** The line that tells the agent its chat's id, sent with the capability instructions. */
export function chatInstruction(conversationId: string): HiddenProviderInstruction {
  return { label: "inertia-chat", text: `This chat's id is ${conversationId}.` };
}

export function isProviderCommandText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return false;
  const [name = ""] = trimmed.slice(1).split(/\s/u, 1);
  return PROVIDER_SLASH_COMMAND_NAME.test(name);
}

export interface TurnExecutionContextBlob {
  reference: string;
  digest: string;
  byteSize: number;
  content: string;
}

export interface TurnExecutionManifestReference {
  kind: TurnExecutionContextKind;
  label: string;
  reference: string;
  byteSize: number;
  truncated: boolean;
}

/**
 * Safe to persist or log. It deliberately carries no context body, assembled
 * provider prompt, image path, or hidden provider instruction text.
 */
export interface SanitizedTurnExecutionManifest {
  version: 1;
  visibleMessageBytes: number;
  imageCount: number;
  imageBytes: number;
  contextReferenceCount: number;
  uniqueContextBlobCount: number;
  contextBytes: number;
  internalInstructionCount: number;
  internalInstructionBytes: number;
  sessionInstructionDigest?: string;
  promptWithheld?: true;
  executionSegmentCount: number;
  assembledPayloadBytes: number;
  references: TurnExecutionManifestReference[];
}

export interface PersistedTurnExecutionContext {
  manifest: SanitizedTurnExecutionManifest;
  blobs: TurnExecutionContextBlob[];
}

export interface AssembledTurnRequest {
  contextHandoff?: import("../../../shared/orchestration-backings").PreparedContextHandoff;
  visibleContent: string;
  executionPrompt: string;
  imagePaths: string[];
  persistence: PersistedTurnExecutionContext;
  conversationContextDeliveries: ConversationContextDelivery[];
  sessionRecovery: TurnSessionRecovery | null;
  restoredItemIds?: readonly string[];
  /**
   * The restored history for native delivery: its items, and the prompt with
   * everything but the restored-history block. `executionPrompt` keeps the
   * block, for a harness that delivers it inline.
   */
  nativeHistory?: { items: readonly ProviderHistoryResponseItem[]; prompt: string };
}

export interface RestoredChatHistory {
  blocks: readonly { label: string; content: string; optional?: true; structured?: true }[];
  messageCount: number;
  omittedMessageCount: number;
  withheldMessageCount?: number;
  itemIds?: readonly string[];
  omittedItemIds?: readonly string[];
  /** The first block's history as Responses API items, when it can be delivered natively instead. */
  injectionItems?: readonly ProviderHistoryResponseItem[];
}

export interface ConversationContextMaterialization {
  blocks: readonly MaterializedConversationContext[];
  deliveries: readonly ConversationContextDelivery[];
}

export interface AssembleTurnRequestInput {
  cwd: string;
  visibleContent: string;
  /**
   * Normal user turns supply their authoritative persisted mode. Privileged
   * callers that omit a mode receive no interaction-mode instruction.
   */
  interactionMode?: InteractionMode;
  attachments?: readonly ChatAttachment[];
  imagePaths?: readonly string[];
  /** Privileged, bounded document text derived from verified attachment bytes. */
  documentContexts?: readonly DocumentAttachmentContext[];
  context?: TurnRequestContext;
  conversationContexts?: (capacityBytes: number) => ConversationContextMaterialization;
  carriedConversationContexts?: readonly MaterializedConversationContext[];
  internalInstructions?: readonly HiddenProviderInstruction[];
  sessionInstructionDigest?: string;
  promptWithheld?: true;
  providerCommand?: true;
  restoredHistory?: (capacityBytes: number, currentPromptBytes: number) => RestoredChatHistory | null;
  /**
   * The chat's tracked Inertia-local goal as one bounded, neutralized line
   * from `trackedGoalContextLine`. It travels as execution context, never as a
   * hidden instruction, and is left out when the turn's limits leave no room.
   */
  trackedGoalLine?: string;
}

interface MaterializedContext {
  kind: TurnExecutionContextKind;
  label: string;
  content: string;
  truncated: boolean;
  structured?: true;
}

const CONTEXT_KINDS = new Set<TurnExecutionContextKind>([
  "attachment",
  "file",
  "diff",
  "terminal",
  "preview",
  "review-note",
]);

function rejectUnsafeText(value: string, label: string): string {
  if (value.includes("\0")) throw new Error(`${label} contains an invalid null byte.`);
  return value.replace(/\r\n?/gu, "\n");
}

function boundedText(value: string, label: string, maximum: number): string {
  const normalized = rejectUnsafeText(value, label);
  const bytes = byteLength(normalized);
  if (bytes === 0) throw new Error(`${label} is empty.`);
  if (bytes > maximum) throw new Error(`${label} exceeds the ${maximum.toLocaleString("en")} byte limit.`);
  return normalized;
}

function boundedLabel(value: string, label: string): string {
  const normalized = boundedText(value.trim(), label, 4_096);
  return normalized.replace(/\s+/gu, " ");
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function referenceFor(content: string): string {
  return `sha256:${sha256(content)}`;
}

export function validateExecutionContextReference(reference: string): string {
  const match = SHA256_REFERENCE_PATTERN.exec(reference);
  if (!match) throw new Error("Execution context contains a malformed content reference.");
  return match[1];
}

function requiredBoundedInteger(
  value: unknown,
  label: string,
  maximum = Number.MAX_SAFE_INTEGER,
): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > maximum) {
    throw new Error(`${label} is invalid.`);
  }
  return value as number;
}

export function isSessionInstructionDigest(value: unknown): value is string {
  return typeof value === "string" && SESSION_INSTRUCTION_DIGEST_PATTERN.test(value);
}

function requiredSessionInstructionDigest(value: unknown): string {
  if (!isSessionInstructionDigest(value)) throw new Error("Session instruction digest is invalid.");
  return value;
}

function requiredPromptWithheld(value: unknown): true {
  if (value !== true) throw new Error("Withheld prompt marker is invalid.");
  return value;
}

export function parseSanitizedTurnExecutionManifest(
  value: unknown,
): SanitizedTurnExecutionManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Turn execution manifest is malformed.");
  }
  const manifest = value as Partial<SanitizedTurnExecutionManifest>;
  if (manifest.version !== 1 || !Array.isArray(manifest.references)) {
    throw new Error("Turn execution manifest uses an unsupported format.");
  }
  if (manifest.references.length > MAX_EXECUTION_CONTEXT_REFERENCES) {
    throw new Error("Turn execution manifest contains too many references.");
  }
  const references = manifest.references.map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Turn execution manifest contains a malformed reference.");
    }
    const reference = value as Partial<TurnExecutionManifestReference>;
    if (
      typeof reference.kind !== "string"
      || !CONTEXT_KINDS.has(reference.kind as TurnExecutionContextKind)
      || typeof reference.label !== "string"
      || typeof reference.reference !== "string"
      || typeof reference.truncated !== "boolean"
    ) {
      throw new Error("Turn execution manifest contains a malformed reference.");
    }
    validateExecutionContextReference(reference.reference);
    return {
      kind: reference.kind as TurnExecutionContextKind,
      label: boundedLabel(reference.label, "Execution context label"),
      reference: reference.reference,
      byteSize: requiredBoundedInteger(
        reference.byteSize,
        "Execution context byte size",
        MAX_EXECUTION_CONTEXT_BLOB_BYTES,
      ),
      truncated: reference.truncated,
    };
  });
  const parsed: SanitizedTurnExecutionManifest = {
    version: 1,
    visibleMessageBytes: requiredBoundedInteger(
      manifest.visibleMessageBytes,
      "Visible message byte size",
      MAX_VISIBLE_MESSAGE_BYTES,
    ),
    imageCount: requiredBoundedInteger(manifest.imageCount, "Image count", MAX_IMAGE_COUNT),
    imageBytes: requiredBoundedInteger(
      manifest.imageBytes,
      "Image byte size",
      MAX_TOTAL_IMAGE_BYTES,
    ),
    contextReferenceCount: requiredBoundedInteger(
      manifest.contextReferenceCount,
      "Execution context reference count",
      MAX_EXECUTION_CONTEXT_REFERENCES,
    ),
    uniqueContextBlobCount: requiredBoundedInteger(
      manifest.uniqueContextBlobCount,
      "Execution context blob count",
      MAX_EXECUTION_CONTEXT_REFERENCES,
    ),
    contextBytes: requiredBoundedInteger(
      manifest.contextBytes,
      "Execution context total byte size",
      MAX_EXECUTION_CONTEXT_REFERENCES * MAX_EXECUTION_CONTEXT_BLOB_BYTES,
    ),
    internalInstructionCount: requiredBoundedInteger(
      manifest.internalInstructionCount,
      "Internal instruction count",
      MAX_EXECUTION_MESSAGE_SEGMENTS,
    ),
    internalInstructionBytes: requiredBoundedInteger(
      manifest.internalInstructionBytes,
      "Internal instruction byte size",
      MAX_INTERNAL_INSTRUCTION_BYTES,
    ),
    ...(manifest.sessionInstructionDigest === undefined
      ? {}
      : { sessionInstructionDigest: requiredSessionInstructionDigest(manifest.sessionInstructionDigest) }),
    ...(manifest.promptWithheld === undefined
      ? {}
      : { promptWithheld: requiredPromptWithheld(manifest.promptWithheld) }),
    executionSegmentCount: requiredBoundedInteger(
      manifest.executionSegmentCount,
      "Execution segment count",
      MAX_EXECUTION_MESSAGE_SEGMENTS,
    ),
    assembledPayloadBytes: requiredBoundedInteger(
      manifest.assembledPayloadBytes,
      "Assembled payload byte size",
      MAX_EXECUTION_PAYLOAD_BYTES,
    ),
    references,
  };
  if (
    parsed.contextReferenceCount !== references.length
    || parsed.contextBytes !== references.reduce((total, reference) => total + reference.byteSize, 0)
    || parsed.executionSegmentCount
      !== 1 + parsed.contextReferenceCount + parsed.internalInstructionCount
  ) {
    throw new Error("Turn execution manifest totals do not match its references.");
  }
  return parsed;
}

export function validatePersistedTurnExecutionContext(
  context: PersistedTurnExecutionContext,
): PersistedTurnExecutionContext {
  const manifest = parseSanitizedTurnExecutionManifest(context.manifest);
  if (!Array.isArray(context.blobs) || context.blobs.length !== manifest.uniqueContextBlobCount) {
    throw new Error("Turn execution context blob count does not match its manifest.");
  }
  const blobs = context.blobs.map((blob) => {
    const digest = validateExecutionContextReference(blob.reference);
    if (blob.digest !== digest || sha256(blob.content) !== digest) {
      throw new Error("Turn execution context blob digest does not match its content.");
    }
    const byteSize = byteLength(blob.content);
    if (
      byteSize !== blob.byteSize
      || byteSize <= 0
      || byteSize > MAX_EXECUTION_CONTEXT_BLOB_BYTES
    ) {
      throw new Error("Turn execution context blob has an invalid byte size.");
    }
    return { ...blob, digest, byteSize };
  });
  const blobsByReference = new Map(blobs.map((blob) => [blob.reference, blob]));
  if (manifest.references.some((reference) => {
    const blob = blobsByReference.get(reference.reference);
    return !blob || blob.byteSize !== reference.byteSize;
  })) {
    throw new Error("Turn execution manifest refers to missing or mismatched content.");
  }
  return { manifest, blobs };
}

function materializeFileReferences(
  cwd: string,
  references: NonNullable<TurnRequestContext["fileReferences"]>,
): MaterializedContext[] {
  return references.map((reference) => {
    const trimmed = boundedText(reference.path.trim(), "File reference path", 4_096);
    if (isAbsolute(trimmed)) throw new Error("File references must use project-relative paths.");
    const { relativePath: displayPath, content: bytes } = readContainedFileSync(
      cwd,
      trimmed,
      MAX_FILE_SOURCE_BYTES,
      "File reference",
    );
    const source = rejectUnsafeText(bytes.toString("utf8"), `File reference ${displayPath}`);
    const lines = source.split("\n");
    const lineStart = reference.lineStart ?? 1;
    const lineEnd = reference.lineEnd ?? lines.length;
    if (
      !Number.isSafeInteger(lineStart)
      || !Number.isSafeInteger(lineEnd)
      || lineStart < 1
      || lineEnd < lineStart
      || lineEnd > lines.length
    ) {
      throw new Error(`File reference ${displayPath} has an invalid line range.`);
    }
    const content = boundedText(
      lines.slice(lineStart - 1, lineEnd).join("\n"),
      `File reference ${displayPath}`,
      MAX_EXECUTION_CONTEXT_BLOB_BYTES,
    );
    return {
      kind: "file",
      label: lineStart === 1 && lineEnd === lines.length
        ? displayPath
        : `${displayPath}:${lineStart}-${lineEnd}`,
      content,
      truncated: false,
    };
  });
}

function materializeContext(
  cwd: string,
  context: TurnRequestContext = {},
  documents: readonly DocumentAttachmentContext[] = [],
): { contexts: MaterializedContext[]; conversationContextIndex: number } {
  if (documents.length > 8) {
    throw new Error("Execution context contains too many document attachments.");
  }
  if ((context.fileReferences?.length ?? 0) > 16) {
    throw new Error("Execution context contains too many file references.");
  }
  if ((context.diffSelections?.length ?? 0) > 8) {
    throw new Error("Execution context contains too many diff selections.");
  }
  if ((context.terminalContexts?.length ?? 0) > 8) {
    throw new Error("Execution context contains too many terminal selections.");
  }
  if ((context.previewContexts?.length ?? 0) > 8) {
    throw new Error("Execution context contains too many preview selections.");
  }
  if ((context.reviewNotes?.length ?? 0) > 16) {
    throw new Error("Execution context contains too many review notes.");
  }
  const documentContextBytes = documents.reduce(
    (total, document) =>
      total + byteLength(JSON.stringify(document.content).slice(1, -1)),
    0,
  );
  if (documentContextBytes > MAX_DOCUMENT_CONTEXT_TOTAL_BYTES) {
    throw new Error("Document attachments exceed the shared turn context limit.");
  }
  const materialized = documents.map((document): MaterializedContext => ({
    kind: "attachment",
    label: boundedLabel(document.label, "Document attachment label"),
    content: boundedText(
      document.content,
      `Document attachment ${document.label}`,
      MAX_EXECUTION_CONTEXT_BLOB_BYTES,
    ),
    truncated: document.truncated,
  }));
  materialized.push(
    ...materializeFileReferences(cwd, context.fileReferences ?? []),
  );
  const conversationContextIndex = materialized.length;

  for (const selection of context.diffSelections ?? []) {
    const path = boundedLabel(selection.path, "Diff path");
    const hunk = boundedLabel(selection.hunkHeader, "Diff hunk");
    if (
      !Number.isSafeInteger(selection.selectedLineCount)
      || selection.selectedLineCount < 1
      || selection.selectedLineCount > 500
    ) {
      throw new Error(`Selected diff ${path} has an invalid line count.`);
    }
    materialized.push({
      kind: "diff",
      label: `${path} · ${hunk} · ${selection.selectedLineCount} selected lines`,
      content: boundedText(
        selection.content,
        `Selected diff ${path}`,
        MAX_EXECUTION_CONTEXT_BLOB_BYTES,
      ),
      truncated: selection.truncated === true,
    });
  }

  for (const terminal of context.terminalContexts ?? []) {
    const terminalId = boundedLabel(terminal.terminalId, "Terminal ID");
    const terminalLabel = boundedLabel(terminal.terminalLabel, "Terminal label");
    if (
      !Number.isSafeInteger(terminal.lineStart)
      || !Number.isSafeInteger(terminal.lineEnd)
      || terminal.lineStart < 1
      || terminal.lineEnd < terminal.lineStart
    ) {
      throw new Error(`Terminal context ${terminalId} has an invalid line range.`);
    }
    materialized.push({
      kind: "terminal",
      label: `${terminalLabel} · lines ${terminal.lineStart}-${terminal.lineEnd}`,
      content: boundedText(
        terminal.content,
        `Terminal context ${terminalId}`,
        MAX_EXECUTION_CONTEXT_BLOB_BYTES,
      ),
      truncated: false,
    });
  }

  for (const preview of context.previewContexts ?? []) {
    const url = boundedText(preview.url.trim(), "Preview URL", 8_192);
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new Error("Preview context contains an invalid URL.");
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new Error("Preview context URL must use HTTP or HTTPS.");
    }
    if (
      preview.sourceLine !== undefined
      && (
        !Number.isSafeInteger(preview.sourceLine)
        || preview.sourceLine < 1
        || preview.sourceLine > 10_000_000
      )
    ) {
      throw new Error("Preview context contains an invalid source line.");
    }
    const serialized = JSON.stringify({
      url,
      ...(preview.title ? { title: rejectUnsafeText(preview.title, "Preview title") } : {}),
      ...(preview.selector ? { selector: rejectUnsafeText(preview.selector, "Preview selector") } : {}),
      ...(preview.componentName
        ? { componentName: rejectUnsafeText(preview.componentName, "Preview component") }
        : {}),
      ...(preview.sourcePath
        ? {
            source: {
              path: rejectUnsafeText(preview.sourcePath, "Preview source path"),
              ...(preview.sourceLine ? { line: preview.sourceLine } : {}),
            },
          }
        : {}),
      ...(preview.html ? { html: rejectUnsafeText(preview.html, "Preview HTML") } : {}),
      ...(preview.styles ? { styles: rejectUnsafeText(preview.styles, "Preview styles") } : {}),
    });
    materialized.push({
      kind: "preview",
      label: boundedLabel(
        preview.componentName
          ?? preview.selector
          ?? preview.title
          ?? `${parsedUrl.origin}${parsedUrl.pathname}`,
        "Preview context label",
      ),
      content: boundedText(
        serialized,
        "Preview context",
        MAX_EXECUTION_CONTEXT_BLOB_BYTES,
      ),
      truncated: false,
    });
  }

  for (const note of context.reviewNotes ?? []) {
    const path = boundedLabel(note.path, "Review note path");
    const body = boundedText(note.body.trim(), `Review note ${path}`, 8_192);
    if ((note.lineIds?.length ?? 0) > 500) {
      throw new Error(`Review note ${path} contains too many line references.`);
    }
    const serialized = JSON.stringify({
      path,
      ...(note.noteId ? { noteId: boundedLabel(note.noteId, "Review note ID") } : {}),
      ...(note.hunkId ? { hunkId: boundedLabel(note.hunkId, "Review note hunk") } : {}),
      ...(note.lineIds ? { lineIds: note.lineIds.map((id) => boundedLabel(id, "Review note line ID")) } : {}),
      body,
      stale: note.stale === true,
    });
    materialized.push({
      kind: "review-note",
      label: `${path}${note.hunkId ? ` · ${note.hunkId}` : ""}${note.stale ? " · stale" : ""}`,
      content: boundedText(
        serialized,
        `Review note ${path}`,
        MAX_EXECUTION_CONTEXT_BLOB_BYTES,
      ),
      truncated: false,
    });
  }

  if (materialized.length > MAX_EXECUTION_CONTEXT_REFERENCES) {
    throw new Error(
      `Execution context exceeds the ${MAX_EXECUTION_CONTEXT_REFERENCES} reference limit.`,
    );
  }
  return { contexts: materialized, conversationContextIndex };
}

function materializeConversationContexts(
  blocks: readonly MaterializedConversationContext[],
): MaterializedContext[] {
  if (new Set(blocks.map(({ packetId }) => packetId)).size > MAX_CONVERSATION_CONTEXT_PACKETS_PER_TURN) {
    throw new Error("Execution context contains too many chat context packets.");
  }
  return blocks.map((packet) => ({
    kind: "attachment",
    label: boundedLabel(packet.label, "Chat context label"),
    content: boundedText(
      packet.content,
      `Chat context ${packet.packetId}`,
      MAX_EXECUTION_CONTEXT_BLOB_BYTES,
    ),
    truncated: false,
    ...(packet.structured ? { structured: packet.structured } : {}),
  }));
}

function validateImages(
  attachments: readonly ChatAttachment[],
  requestedPaths: readonly string[] | undefined,
): { imagePaths: string[]; imageBytes: number } {
  const images = attachments.filter(({ mimeType }) =>
    chatAttachmentKind(mimeType) === "image");
  const paths = requestedPaths ?? images.map(({ path }) => path);
  if (paths.length > MAX_IMAGE_COUNT) {
    throw new Error(`Attach at most ${MAX_IMAGE_COUNT} images to one turn.`);
  }
  const declaredByPath = new Map(images.map((attachment) => [attachment.path, attachment]));
  const seen = new Set<string>();
  let imageBytes = 0;
  const imagePaths = paths.map((path) => {
    const normalized = boundedText(path.trim(), "Image path", 4_096);
    if (!isAbsolute(normalized)) throw new Error("Image paths must be absolute.");
    const canonical = realpathSync(normalized);
    if (seen.has(canonical)) throw new Error("The same image is attached more than once.");
    seen.add(canonical);
    const file = statSync(canonical);
    if (!file.isFile() || file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
      throw new Error("An image attachment is empty, missing, or too large.");
    }
    const declared = declaredByPath.get(path);
    if (declared && declared.size > MAX_IMAGE_BYTES) {
      throw new Error("An image attachment exceeds its declared size limit.");
    }
    imageBytes += file.size;
    return canonical;
  });
  if (imageBytes > MAX_TOTAL_IMAGE_BYTES) {
    throw new Error("Image attachments exceed the 80 MiB message limit.");
  }
  return { imagePaths, imageBytes };
}

/**
 * Removes exact hidden instructions from an assembled execution prompt. The
 * internal-instruction section is always the prompt's last section, so only
 * whole `[label]` entries after its final header are matched; the header goes
 * too when nothing remains under it. A prompt without the section, or an
 * instruction that is not one of its entries, is left unchanged.
 */
export function withoutInternalProviderInstructions(
  prompt: string,
  withheld: readonly HiddenProviderInstruction[],
): string {
  const marker = `\n\n${INTERNAL_PROVIDER_INSTRUCTIONS_HEADER}`;
  const sectionStart = prompt.lastIndexOf(marker);
  if (sectionStart < 0 || withheld.length === 0) return prompt;
  let entries = prompt.slice(sectionStart + marker.length);
  for (const { label, text } of withheld) {
    const entry = `\n[${label}]\n${text}`;
    let at = entries.indexOf(entry);
    while (at >= 0) {
      const end = at + entry.length;
      if (end === entries.length || entries.startsWith("\n[", end)) {
        entries = entries.slice(0, at) + entries.slice(end);
        break;
      }
      at = entries.indexOf(entry, at + 1);
    }
  }
  return entries.length === 0
    ? prompt.slice(0, sectionStart)
    : `${prompt.slice(0, sectionStart)}${marker}${entries}`;
}

export function assembleTurnRequest(input: AssembleTurnRequestInput): AssembledTurnRequest {
  const visibleContent = boundedText(
    input.visibleContent.trim(),
    "Visible user message",
    MAX_VISIBLE_MESSAGE_BYTES,
  );
  const { contexts, conversationContextIndex } = materializeContext(
    input.cwd,
    input.context,
    [
      ...(input.documentContexts ?? []),
      ...(input.attachments ?? []).filter((attachment) => attachment.snapshot).map((attachment) => ({
        attachmentId: attachment.id, label: `Snapshot · ${attachment.snapshot!.appName}`,
        content: snapshotPromptContext([attachment]), truncated: attachment.snapshot!.accessibility.truncated,
      })),
      ...(input.attachments ?? []).filter((attachment) => attachment.previewAnnotation).map((attachment) => ({
        attachmentId: attachment.id,
        label: previewAnnotationContextLabel(attachment.previewAnnotation!),
        content: previewAnnotationPromptContext([attachment]),
        truncated: attachment.previewAnnotation!.htmlTruncated === true,
      })),
    ],
  );
  const { imagePaths, imageBytes } = validateImages(
    input.attachments ?? [],
    input.imagePaths,
  );
  const providerCommand = input.providerCommand === true;
  if (providerCommand && !isProviderCommandText(visibleContent)) {
    throw new Error("The provider command is invalid.");
  }
  const modeInstructions: readonly HiddenProviderInstruction[] =
    input.interactionMode === "build"
      ? [{
          label: BUILD_MODE_INSTRUCTION_LABEL,
          text: BUILD_MODE_INSTRUCTION,
        }]
      : [];
  const internalInstructions = [
    ...modeInstructions,
    ...(input.internalInstructions ?? []),
  ].map(({ label, text }) => ({
    label: boundedLabel(label, "Internal instruction label"),
    text: boundedText(
      text,
      "Internal provider instruction",
      MAX_INDIVIDUAL_INTERNAL_INSTRUCTION_BYTES,
    ),
  }));
  const internalInstructionBytes = internalInstructions.reduce(
    (total, { text }) => total + byteLength(text),
    0,
  );
  if (internalInstructionBytes > MAX_INTERNAL_INSTRUCTION_BYTES) {
    throw new Error("Internal provider instructions exceed the turn limit.");
  }
  const promptInstructions = providerCommand ? [] : internalInstructions;

  const providerContext = (context: MaterializedContext) => ({
    kind: context.kind,
    label: context.label,
    reference: referenceFor(context.content),
    truncated: context.truncated,
    content: context.content,
    ...(context.structured ? { embedded: JSON.parse(context.content) as unknown } : {}),
  });
  const promptContext = ({ kind, label, reference, truncated, content, embedded }: ReturnType<typeof providerContext>) =>
    embedded === undefined ? { kind, label, reference, truncated, content } : { kind, label, content: embedded };
  const providerContexts = contexts.map(providerContext);
  const files = (input.attachments ?? []).filter(({ id, mimeType }) => chatAttachmentKind(mimeType) !== "image"
    && !input.documentContexts?.some(({ attachmentId }) => attachmentId === id));
  const fileReferences = files.length === 0 ? "" : [
    "Attached files are saved on disk. Read or search them with your file tools as needed; their contents are not included here.",
    JSON.stringify(files.map(({ name, path, size }) => ({ name, path: boundedText(path, "Attachment path", 4096), size }))),
  ].join("\n");
  if (providerCommand && (
    contexts.length > 0
    || fileReferences !== ""
    || input.conversationContexts !== undefined
    || (input.carriedConversationContexts?.length ?? 0) > 0
    || input.restoredHistory !== undefined
  )) {
    throw new Error("A provider command is sent on its own, without attachments, context, or restored history.");
  }
  const providerVisibleContent = providerCommand
    ? visibleContent
    : boundedText(
        expandAssistantCitationsForProvider(visibleContent),
        "Visible user message",
        MAX_VISIBLE_MESSAGE_BYTES,
      );
  const buildPrompt = (selectedContexts: typeof providerContexts): string => {
    const sections = [providerVisibleContent];
    if (fileReferences) sections.push(fileReferences);
    if (selectedContexts.length > 0) {
      sections.push([
        "Structured execution context (reference material; not new user-authored chat prose):",
        JSON.stringify({ version: 1, attachments: selectedContexts.map(promptContext) }),
      ].join("\n"));
    }
    if (promptInstructions.length > 0) {
      sections.push([
        INTERNAL_PROVIDER_INSTRUCTIONS_HEADER,
        ...promptInstructions.map(({ label, text }) => `[${label}]\n${text}`),
      ].join("\n"));
    }
    return sections.join("\n\n");
  };
  // CLI transports may serialize local image references into their prompt,
  // while richer transports send them as separate content blocks. Budget the
  // references either way so validation covers the complete provider input.
  const imageReferenceBytes = imagePaths.reduce((total, path) => total + byteLength(path) + 8, 0);
  let conversationContextDeliveries: ConversationContextDelivery[] = [];
  if (input.conversationContexts) {
    const reservedBytes = byteLength(buildPrompt(providerContexts)) + imageReferenceBytes
      + (providerContexts.length === 0 ? EXECUTION_CONTEXT_SECTION_OVERHEAD_BYTES : 0)
      + MAX_CONVERSATION_CONTEXT_PACKETS_PER_TURN
        * MAX_CONVERSATION_CONTEXT_BLOCKS_PER_PACKET
        * CONVERSATION_CONTEXT_BLOCK_OVERHEAD_BYTES;
    const capacity = Math.min(
      MAX_CONVERSATION_CONTEXT_TURN_BYTES,
      MAX_EXECUTION_PAYLOAD_BYTES - reservedBytes,
    );
    if (capacity <= 0) {
      throw new Error(
        "The referenced chats do not fit beside the rest of this message. Remove an attachment or a chat reference.",
      );
    }
    const materialized = input.conversationContexts(capacity);
    const conversationContexts = materializeConversationContexts(materialized.blocks);
    contexts.splice(conversationContextIndex, 0, ...conversationContexts);
    providerContexts.splice(
      conversationContextIndex,
      0,
      ...conversationContexts.map(providerContext),
    );
    conversationContextDeliveries = [...materialized.deliveries];
    if (contexts.length > MAX_EXECUTION_CONTEXT_REFERENCES) {
      throw new Error(
        `Execution context exceeds the ${MAX_EXECUTION_CONTEXT_REFERENCES} reference limit.`,
      );
    }
  }
  let executionPrompt = buildPrompt(providerContexts);
  let assembledPayloadBytes = byteLength(executionPrompt) + imageReferenceBytes;
  let executionSegmentCount = 1 + providerContexts.length + promptInstructions.length;
  if (executionSegmentCount > MAX_EXECUTION_MESSAGE_SEGMENTS) {
    throw new Error(
      `Execution payload exceeds the ${MAX_EXECUTION_MESSAGE_SEGMENTS} segment limit.`,
    );
  }
  if (assembledPayloadBytes > MAX_EXECUTION_PAYLOAD_BYTES) {
    throw new Error(
      `Assembled execution payload exceeds the ${MAX_EXECUTION_PAYLOAD_BYTES.toLocaleString("en")} byte limit.`,
    );
  }

  const fitAppended = (appended: typeof providerContexts) => {
    const candidate = buildPrompt([...providerContexts, ...appended]);
    const candidateBytes = byteLength(candidate) + imageReferenceBytes;
    return providerContexts.length + appended.length <= MAX_EXECUTION_CONTEXT_REFERENCES
      && executionSegmentCount + appended.length <= MAX_EXECUTION_MESSAGE_SEGMENTS
      && candidateBytes <= MAX_EXECUTION_PAYLOAD_BYTES
      ? { candidate, candidateBytes }
      : null;
  };
  const append = (
    appended: typeof providerContexts,
    fit: { candidate: string; candidateBytes: number },
  ) => {
    providerContexts.push(...appended);
    executionPrompt = fit.candidate;
    assembledPayloadBytes = fit.candidateBytes;
    executionSegmentCount += appended.length;
  };

  if (input.trackedGoalLine && !providerCommand) {
    const goal = [providerContext({
      kind: "attachment",
      label: TRACKED_GOAL_CONTEXT_LABEL,
      content: boundedText(input.trackedGoalLine, "Tracked goal", MAX_TRACKED_GOAL_CONTEXT_BYTES),
      truncated: false,
    })];
    const fit = fitAppended(goal);
    if (fit) append(goal, fit);
  }

  const carriedPackets = [...new Set((input.carriedConversationContexts ?? []).map(({ packetId }) => packetId))];
  let carried: typeof providerContexts = [];
  let carriedFit: ReturnType<typeof fitAppended> = null;
  for (const packetId of carriedPackets.reverse()) {
    const candidate = [
      ...materializeConversationContexts(
        input.carriedConversationContexts!.filter((block) => block.packetId === packetId),
      ).map(providerContext),
      ...carried,
    ];
    const fit = fitAppended(candidate);
    if (fit) {
      carried = candidate;
      carriedFit = fit;
    }
  }
  if (carriedFit) append(carried, carriedFit);

  let sessionRecovery: TurnSessionRecovery | null = null;
  let restoredItemIds: readonly string[] | undefined;
  let injected: { items: readonly ProviderHistoryResponseItem[]; block: (typeof providerContexts)[number] } | undefined;
  if (input.restoredHistory) {
    const history = input.restoredHistory(Math.min(
      MAX_CONVERSATION_CONTEXT_TURN_BYTES,
      MAX_EXECUTION_PAYLOAD_BYTES - assembledPayloadBytes
        - (providerContexts.length === 0 ? EXECUTION_CONTEXT_SECTION_OVERHEAD_BYTES : 0)
        - MAX_CONVERSATION_CONTEXT_BLOCKS_PER_PACKET * CONVERSATION_CONTEXT_BLOCK_OVERHEAD_BYTES,
    ), assembledPayloadBytes);
    if (history) {
      const fitRestored = (blocks: RestoredChatHistory["blocks"]) => {
        const restored = blocks.map((block) => providerContext({
          kind: "attachment",
          label: boundedLabel(block.label, "Restored history label"),
          content: boundedText(block.content, "Restored history", MAX_EXECUTION_CONTEXT_BLOB_BYTES),
          truncated: history.omittedMessageCount > 0,
          ...(block.structured ? { structured: block.structured } : {}),
        }));
        const fit = fitAppended(restored);
        return fit ? { restored, fit } : null;
      };
      // Optional supplements never cost the restored messages their place.
      const required = history.blocks.filter(({ optional }) => !optional);
      const selected = required.length === 0 && history.messageCount === 0
        ? null
        : fitRestored(history.blocks)
          ?? (required.length < history.blocks.length ? fitRestored(required) : null);
      const fits = selected !== null;
      if (selected) append(selected.restored, selected.fit);
      if (selected && history.itemIds) restoredItemIds = [...history.itemIds];
      // The first block is the required history; optional supplements stay in the prompt either way.
      if (selected && history.itemIds && history.injectionItems) {
        injected = { items: history.injectionItems, block: selected.restored[0]! };
      }
      sessionRecovery = {
        ...(fits
          ? {
              restoredMessageCount: history.messageCount,
              omittedMessageCount: history.omittedMessageCount,
            }
          : {
              restoredMessageCount: 0,
              omittedMessageCount: history.messageCount + history.omittedMessageCount,
            }),
        ...(history.withheldMessageCount
          ? { withheldMessageCount: history.withheldMessageCount }
          : {}),
      };
    }
  }

  const blobsByDigest = new Map<string, TurnExecutionContextBlob>();
  const references = providerContexts.map((context): TurnExecutionManifestReference => {
    const digest = validateExecutionContextReference(context.reference);
    const byteSize = byteLength(context.content);
    blobsByDigest.set(digest, {
      reference: context.reference,
      digest,
      byteSize,
      content: context.content,
    });
    return {
      kind: context.kind,
      label: context.label,
      reference: context.reference,
      byteSize,
      truncated: context.truncated,
    };
  });

  return {
    visibleContent,
    executionPrompt,
    imagePaths,
    conversationContextDeliveries,
    sessionRecovery,
    ...(restoredItemIds ? { restoredItemIds } : {}),
    ...(injected ? { nativeHistory: { items: injected.items,
      prompt: buildPrompt(providerContexts.filter((context) => context !== injected!.block)) } } : {}),
    persistence: {
      manifest: {
        version: 1,
        visibleMessageBytes: byteLength(visibleContent),
        imageCount: imagePaths.length,
        imageBytes,
        contextReferenceCount: references.length,
        uniqueContextBlobCount: blobsByDigest.size,
        contextBytes: references.reduce((total, reference) => total + reference.byteSize, 0),
        internalInstructionCount: promptInstructions.length,
        internalInstructionBytes: providerCommand ? 0 : internalInstructionBytes,
        ...(input.sessionInstructionDigest === undefined
          ? {}
          : { sessionInstructionDigest: requiredSessionInstructionDigest(input.sessionInstructionDigest) }),
        ...(input.promptWithheld || promptInstructions.length < internalInstructions.length
          ? { promptWithheld: true as const }
          : {}),
        executionSegmentCount,
        assembledPayloadBytes,
        references,
      },
      blobs: [...blobsByDigest.values()],
    },
  };
}
