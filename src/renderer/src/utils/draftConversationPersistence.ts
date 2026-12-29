import type {
  ClientCommand,
  Conversation,
} from "@shared/contracts";
import {
  CONVERSATION_GROUP_NAME_MAX_LENGTH,
  isConversationGroupId,
} from "@shared/conversation-groups";
import { isModelSelection } from "@shared/model-routing";
import { plainObject } from "@shared/plain-object";
import { isProviderId } from "@shared/provider";
import { UUID_PATTERN } from "@shared/request-identifiers";

import { buildDraftConversation } from "../lib/newConversation";

type ConversationCreatePayload = Extract<
  ClientCommand,
  { type: "conversation.create" }
>["payload"];

interface PersistedDraftConversation {
  conversation: Conversation;
  payload: ConversationCreatePayload;
  resumeAfterSearch?: boolean;
}

interface PersistedMaterializedDraftConversation {
  acceptedTurnId: string | null;
  acceptedUserMessageId: string | null;
  draftConversationId: string;
  materializedConversationId: string;
  conversation: Conversation;
  payload: ConversationCreatePayload;
}

const STORAGE_KEY = "inertia:new-project-conversation-draft:v1";
const MATERIALIZED_STORAGE_KEY =
  "inertia:new-project-conversation-materialized:v1";
const MAX_ACCEPTED_ID_LENGTH = 200;
const RETIRED_PROVIDER_FIELDS = ["providerId", "modelSelection", "model", "reasoningEffort"];

const CONTROL_CHARACTERS = /\p{Cc}/u;

type FieldGuard = (value: unknown) => boolean;

const isBoolean: FieldGuard = (value) => typeof value === "boolean";
const isUuid: FieldGuard = (value) => typeof value === "string" && UUID_PATTERN.test(value);
const isText = (max: number, min = 0): FieldGuard => (value) => {
  if (typeof value !== "string") return false;
  const length = value.trim().length;
  return length >= min && length <= max;
};
const isNullable = (guard: FieldGuard): FieldGuard => (value) => value === null || guard(value);
const isOneOf = (...allowed: readonly string[]): FieldGuard => (value) =>
  typeof value === "string" && allowed.includes(value);

const isConversationGroup: FieldGuard = (value) => {
  if (!plainObject(value) || Object.keys(value).length !== 2) return false;
  if (typeof value.id !== "string" || typeof value.name !== "string") return false;
  const name = value.name.trim();
  return isConversationGroupId(value.id)
    && name.length > 0
    && [...name].length <= CONVERSATION_GROUP_NAME_MAX_LENGTH
    && !CONTROL_CHARACTERS.test(name);
};

const REQUIRED_PAYLOAD_FIELDS = ["projectId", "title"] as const;
const PAYLOAD_FIELDS: Readonly<Record<keyof ConversationCreatePayload, FieldGuard>> = {
  projectId: isUuid,
  draftConversationId: isUuid,
  title: isText(120, 1),
  providerId: isProviderId,
  modelSelection: isModelSelection,
  model: isText(160),
  reasoningEffort: isText(40),
  interactionMode: isOneOf("build", "plan"),
  accessMode: isOneOf("supervised", "auto-edit", "full"),
  activate: isBoolean,
  useWorktree: isBoolean,
  branch: isNullable(isText(255, 1)),
  worktreePath: isNullable((value) => typeof value === "string" && value.length > 0 && value.length <= 4_096),
  group: isConversationGroup,
};

function isPersistedDraftPayload(value: unknown): value is ConversationCreatePayload {
  return plainObject(value)
    && REQUIRED_PAYLOAD_FIELDS.every((field) => Object.hasOwn(value, field))
    && Object.entries(value).every(([field, content]) =>
      Object.hasOwn(PAYLOAD_FIELDS, field)
      && PAYLOAD_FIELDS[field as keyof ConversationCreatePayload](content));
}

export function parsePersistedDraftPayload(value: unknown): ConversationCreatePayload | null {
  if (!isPersistedDraftPayload(value)) return null;
  const { title, model, reasoningEffort, branch, group } = value;
  return {
    ...value,
    title: title.trim(),
    ...(model !== undefined && { model: model.trim() }),
    ...(reasoningEffort !== undefined && { reasoningEffort: reasoningEffort.trim() }),
    ...(typeof branch === "string" && { branch: branch.trim() }),
    ...(group !== undefined && { group: { ...group, name: group.name.trim() } }),
  };
}

function withRetiredProviderFallback(payload: unknown): unknown {
  if (!payload || typeof payload !== "object") return payload;
  const candidate = payload as Record<string, unknown>;
  const harnessId = (candidate.modelSelection as { harnessId?: unknown } | null | undefined)?.harnessId;
  if (
    candidate.providerId !== "gemini"
    && !(typeof harnessId === "string" && harnessId.startsWith("gemini-"))
  ) return payload;
  return {
    ...Object.fromEntries(Object.entries(candidate)
      .filter(([key]) => !RETIRED_PROVIDER_FIELDS.includes(key))),
    providerId: "antigravity",
  };
}

function isAcceptedId(value: unknown): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= MAX_ACCEPTED_ID_LENGTH
    && !value.includes("\0");
}

function readPersistedDraftRecord(): PersistedDraftConversation | null {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  const candidate = JSON.parse(raw) as {
    version?: unknown;
    state?: unknown;
    conversationId?: unknown;
    createdAt?: unknown;
    payload?: unknown;
    resumeAfterSearch?: unknown;
  };
  if (
    (candidate.version !== 1 && candidate.version !== 2)
    || (
      candidate.version === 2
      && candidate.state !== "draft"
    )
    || typeof candidate.conversationId !== "string"
    || !UUID_PATTERN.test(candidate.conversationId)
    || typeof candidate.createdAt !== "string"
    || !Number.isFinite(Date.parse(candidate.createdAt))
  ) {
    window.localStorage.removeItem(STORAGE_KEY);
    return null;
  }
  const payload = parsePersistedDraftPayload(withRetiredProviderFallback(candidate.payload));
  if (payload === null) {
    window.localStorage.removeItem(STORAGE_KEY);
    return null;
  }
  return {
    resumeAfterSearch: candidate.resumeAfterSearch === true,
    payload,
    conversation: buildDraftConversation(payload, {
      id: candidate.conversationId,
      now: candidate.createdAt,
    }),
  };
}

export function readPersistedDraftConversation():
  PersistedDraftConversation | null {
  try {
    const draft = readPersistedDraftRecord();
    const materialized = readPersistedMaterializedDraftConversation();
    return (
      draft
      && materialized?.draftConversationId !== draft.conversation.id
    )
      ? draft
      : null;
  } catch {
    return null;
  }
}

export function readPersistedMaterializedDraftConversation():
  PersistedMaterializedDraftConversation | null {
  try {
    const raw = window.localStorage.getItem(MATERIALIZED_STORAGE_KEY);
    if (!raw) return null;
    const candidate = JSON.parse(raw) as {
      version?: unknown;
      acceptedTurnId?: unknown;
      acceptedUserMessageId?: unknown;
      draftConversationId?: unknown;
      conversationId?: unknown;
      projectId?: unknown;
      createdAt?: unknown;
      payload?: unknown;
    };
    if (
      candidate.version !== 1
      && candidate.version !== 2
    ) {
      window.localStorage.removeItem(MATERIALIZED_STORAGE_KEY);
      return null;
    }
    const acceptedTurnId = candidate.version === 2
      ? candidate.acceptedTurnId
      : null;
    const acceptedUserMessageId = candidate.version === 2
      ? candidate.acceptedUserMessageId
      : null;
    if (
      (
        acceptedTurnId !== null
        && !isAcceptedId(acceptedTurnId)
      )
      || (
        acceptedUserMessageId !== null
        && !isAcceptedId(acceptedUserMessageId)
      )
      || (acceptedTurnId === null) !== (acceptedUserMessageId === null)
      || typeof candidate.draftConversationId !== "string"
      || !UUID_PATTERN.test(candidate.draftConversationId)
      || typeof candidate.conversationId !== "string"
      || !UUID_PATTERN.test(candidate.conversationId)
      || typeof candidate.projectId !== "string"
      || !UUID_PATTERN.test(candidate.projectId)
      || typeof candidate.createdAt !== "string"
      || !Number.isFinite(Date.parse(candidate.createdAt))
    ) {
      window.localStorage.removeItem(MATERIALIZED_STORAGE_KEY);
      return null;
    }
    const payload = parsePersistedDraftPayload(withRetiredProviderFallback(candidate.payload));
    if (payload?.projectId !== candidate.projectId) {
      window.localStorage.removeItem(MATERIALIZED_STORAGE_KEY);
      return null;
    }
    return {
      acceptedTurnId,
      acceptedUserMessageId,
      draftConversationId: candidate.draftConversationId,
      materializedConversationId: candidate.conversationId,
      payload,
      conversation: buildDraftConversation(payload, {
        id: candidate.draftConversationId,
        now: candidate.createdAt,
      }),
    };
  } catch {
    return null;
  }
}

export function writePersistedDraftConversation(
  draft: PersistedDraftConversation,
): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 2,
        state: "draft",
        conversationId: draft.conversation.id,
        createdAt: draft.conversation.createdAt,
        payload: draft.payload,
        resumeAfterSearch: draft.resumeAfterSearch,
      }),
    );
  } catch {
    // The in-memory draft remains usable when browser storage is unavailable.
  }
}

export function markPersistedDraftConversationMaterialized(
  materialized: PersistedMaterializedDraftConversation,
): void {
  try {
    window.localStorage.setItem(
      MATERIALIZED_STORAGE_KEY,
      JSON.stringify({
        version: 2,
        acceptedTurnId: materialized.acceptedTurnId,
        acceptedUserMessageId: materialized.acceptedUserMessageId,
        draftConversationId: materialized.draftConversationId,
        conversationId: materialized.materializedConversationId,
        projectId: materialized.conversation.projectId,
        createdAt: materialized.conversation.createdAt,
        payload: materialized.payload,
      }),
    );
  } catch {
    // The server-owned conversation remains authoritative without storage.
  }
}

export function markPersistedMaterializedDraftConversationAccepted(
  conversationId: string,
  turnId: string,
  userMessageId: string,
): void {
  try {
    const stored = readPersistedMaterializedDraftConversation();
    if (
      stored?.materializedConversationId !== conversationId
      || !isAcceptedId(turnId)
      || !isAcceptedId(userMessageId)
    ) return;
    markPersistedDraftConversationMaterialized({
      ...stored,
      acceptedTurnId: turnId,
      acceptedUserMessageId: userMessageId,
    });
  } catch {
    // The in-memory acceptance still prevents a duplicate first send.
  }
}

export function forgetPersistedDraftConversation(
  conversationId: string,
): void {
  try {
    const stored = readPersistedDraftRecord();
    if (stored?.conversation.id !== conversationId) return;
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // An inaccessible storage area cannot expose a recoverable draft either.
  }
}

export function forgetPersistedMaterializedDraftConversation(
  conversationId: string,
  disposition: "detach" | "clear",
): void {
  try {
    const stored = readPersistedMaterializedDraftConversation();
    if (stored?.materializedConversationId !== conversationId) return;
    movePromptStash(window.localStorage, stored.draftConversationId, conversationId);
    window.dispatchEvent(new Event(PROMPT_STASH_CHANGED_EVENT));
    forgetPersistedDraftConversation(stored.draftConversationId);
    if (disposition === "clear" || stored.draftConversationId !== conversationId) {
      persistComposerDraft(stored.draftConversationId, "");
    }
    window.localStorage.removeItem(MATERIALIZED_STORAGE_KEY);
  } catch {
    // Reconciliation can retry after the next authoritative snapshot.
  }
}
import { movePromptStash, PROMPT_STASH_CHANGED_EVENT } from "./promptStash";
import { persistComposerDraft } from "./composerDraftPersistence";
