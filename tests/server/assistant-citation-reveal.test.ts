import { EventEmitter } from "node:events";
import type WebSocket from "ws";
import { describe, expect, it, vi } from "vitest";

import { createMessageSearchCommandHandler, MessageSearchController } from "../../src/server/runtime/commands/message-search-commands";
import { serializeAssistantCitation, type AssistantCitation } from "../../src/shared/assistant-citations";
import { parseServerEvent } from "../../src/shared/contracts/server-event-schema";
import { clientCommandSchema } from "../../src/shared/contracts";
import { parseMainWindowTarget } from "../../src/shared/desktop";
import type { MessageSearchTarget } from "../../src/shared/message-search";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const REQUEST = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const citation: AssistantCitation = {
  version: 1,
  conversationId: CONVERSATION,
  messageId: "commentary-1",
  text: "Cache the parsed config per worktree.",
  start: 0,
  end: 37,
  prefix: "",
  suffix: "",
};
const cited: MessageSearchTarget = { projectId: PROJECT, conversationId: CONVERSATION, turnId: "turn-7", messageId: "commentary-1" };

function handler(target: MessageSearchTarget | null) {
  const reveal = vi.fn();
  const send = vi.fn();
  const handle = createMessageSearchCommandHandler({
    searches: new MessageSearchController("unused.sqlite", vi.fn()),
    store: { messageSearchTarget: () => null, assistantCitationTarget: () => target },
    reveal,
    send,
  });
  return { handle, reveal, send };
}

const socket = (): WebSocket => new EventEmitter() as WebSocket;

describe("revealing a cited response in its own window", () => {
  it("validates the quote against any assistant answer and forwards it with the stored turn", async () => {
    const { handle, reveal, send } = handler(cited);
    const command = clientCommandSchema.parse({
      type: "conversation.message.reveal",
      requestId: REQUEST,
      payload: { projectId: PROJECT, conversationId: CONVERSATION, turnId: null, messageId: "commentary-1", focusDetached: true, citation },
    });
    await handle(socket(), command);
    expect(reveal).toHaveBeenCalledWith(cited, citation);
    expect(send).toHaveBeenCalledWith(expect.anything(), { type: "request.ok", requestId: REQUEST });
  });

  it("refuses a quote whose identity does not match the target or whose response is gone", async () => {
    const mismatched = handler(cited);
    await expect(mismatched.handle(socket(), clientCommandSchema.parse({
      type: "conversation.message.reveal",
      requestId: REQUEST,
      payload: { projectId: PROJECT, conversationId: CONVERSATION, turnId: null, messageId: "other", focusDetached: true, citation },
    }))).rejects.toThrow("The cited response is unavailable.");
    const missing = handler(null);
    await expect(missing.handle(socket(), clientCommandSchema.parse({
      type: "conversation.message.reveal",
      requestId: REQUEST,
      payload: { projectId: PROJECT, conversationId: CONVERSATION, turnId: null, messageId: "commentary-1", focusDetached: true, citation },
    }))).rejects.toThrow("The cited response is unavailable.");
    expect(mismatched.reveal).not.toHaveBeenCalled();
    expect(missing.reveal).not.toHaveBeenCalled();
  });

  it("accepts a focus event only when its quote names the same response", () => {
    expect(parseServerEvent({ type: "conversation.message.focus", target: cited, citation })).toEqual({ type: "conversation.message.focus", target: cited, citation });
    expect(() => parseServerEvent({ type: "conversation.message.focus", target: { ...cited, messageId: "other" }, citation })).toThrow();
    expect(() => parseServerEvent({ type: "conversation.message.focus", target: cited, citation: { ...citation, text: "" } })).toThrow();
  });

  it("hands a detached window's quote to the main window only as a well-formed citation target", () => {
    expect(parseMainWindowTarget({ kind: "assistant-citation", citation })).toEqual({ kind: "assistant-citation", citation });
    expect(parseMainWindowTarget({ kind: "assistant-citation", citation: { ...citation, conversationId: "not-a-chat" } })).toBeNull();
    expect(parseMainWindowTarget({ kind: "assistant-citation", citation, extra: true })).toBeNull();
    expect(parseMainWindowTarget({ kind: "assistant-citation", citation: serializeAssistantCitation(citation) })).toBeNull();
  });
});
