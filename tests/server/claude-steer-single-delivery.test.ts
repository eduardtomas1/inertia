import { randomUUID } from "node:crypto";
import type { SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createClaudeAgentSdkHarness } from "../../src/server/provider/claude-agent-sdk-harness";
import {
  CLAUDE_PROTOCOL_SESSION_ID,
  claudeSessionState,
  claudeSuccessResult,
  fixtureClaudeQuery,
} from "../helpers/claude-agent-sdk-protocol";
import { databaseOf, eventually, FOLLOW_UP, FOLLOW_UP_ROUTES, followUpDeliveryChat } from "../support/follow-up-delivery-chat";

type ClaudeTurn = (context: {
  first: SDKUserMessage;
  aborted: Promise<never>;
  delivered: Promise<void>;
  nextPrompt(): Promise<SDKUserMessage>;
}) => AsyncGenerator<SDKMessage>;

const cleanups: Array<() => Promise<void>> = [];

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function lifecycle(command: SDKUserMessage, state: string): SDKMessage {
  return {
    type: "command_lifecycle",
    command_uuid: command.uuid,
    state,
    uuid: randomUUID(),
    session_id: CLAUDE_PROTOCOL_SESSION_ID,
  } as unknown as SDKMessage;
}

function answer(text: string, prompts: readonly SDKUserMessage[]): SDKMessage {
  return {
    ...claudeSuccessResult(text, "completed"),
    user_message_uuid: prompts[0]!.uuid,
    user_message_uuids: prompts.map(({ uuid }) => uuid),
  } as SDKMessage;
}

async function* plainTurn({ first }: Parameters<ClaudeTurn>[0]): AsyncGenerator<SDKMessage> {
  yield lifecycle(first, "started");
  yield claudeSessionState("running");
  yield answer("Second turn done.", [first]);
  yield lifecycle(first, "completed");
  yield claudeSessionState("idle");
}

async function fixture(turns: readonly ClaudeTurn[]) {
  let confirmDelivery!: () => void;
  const delivered = new Promise<void>((resolve) => { confirmDelivery = resolve; });
  const prompts: string[] = [];
  const resumedSessions: Array<string | undefined> = [];
  let launches = 0;
  const harness = createClaudeAgentSdkHarness({
    createQuery: ({ prompt, options }) => {
      const turn = turns[launches++] ?? plainTurn;
      const iterator = (prompt as AsyncIterable<SDKUserMessage>)[Symbol.asyncIterator]();
      const nextPrompt = async (): Promise<SDKUserMessage> => {
        const message = (await iterator.next()).value as SDKUserMessage;
        const content = message.message.content;
        prompts.push(typeof content === "string"
          ? content
          : content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n"));
        return message;
      };
      const signal = options!.abortController!.signal;
      const aborted = new Promise<never>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
      aborted.catch(() => undefined);
      resumedSessions.push(options?.resume);
      return fixtureClaudeQuery((async function* (): AsyncGenerator<SDKMessage> {
        yield* turn({ first: await nextPrompt(), nextPrompt, aborted, delivered });
      })());
    },
  });
  const chat = await followUpDeliveryChat(harness);
  cleanups.push(chat.close);
  const deliver = async (route: keyof typeof chat.deliveries): Promise<void> => {
    await chat.deliveries[route]();
    confirmDelivery();
  };
  return { ...chat, deliver, resumedSessions, launches: () => launches,
    sentFollowUps: () => prompts.filter((prompt) => prompt.includes(FOLLOW_UP)).length };
}

const foldsFollowUpMidTurn: ClaudeTurn = async function* ({ first, nextPrompt, delivered }) {
  yield lifecycle(first, "queued");
  yield lifecycle(first, "started");
  yield claudeSessionState("running");
  const followUp = await nextPrompt();
  yield lifecycle(followUp, "queued");
  yield lifecycle(followUp, "started");
  await delivered;
  yield lifecycle(followUp, "completed");
  yield answer("Both done.", [first, followUp]);
  yield lifecycle(first, "completed");
  yield claudeSessionState("idle");
};

describe("a follow-up sent while Claude works", () => {
  it.each(FOLLOW_UP_ROUTES)(
    "delivers %s once when Claude reads it during the turn",
    async (kind) => {
      const chat = await fixture([foldsFollowUpMidTurn]);
      await chat.running();
      await chat.deliver(kind);
      await eventually(() => expect(chat.store.agentTurn(chat.initial.turn.id).status).toBe("completed"));
      await chat.settle();

      expect(chat.sentFollowUps()).toBe(1);
      expect(chat.launches()).toBe(1);
      expect(chat.unreadFollowUps()).toEqual([]);
      expect(chat.store.queuedMessages.list(chat.conversation.id)).toEqual([]);
      expect(chat.store.orchestration.queue.listActive(chat.conversation.id)).toEqual([]);
    },
  );

  it("delivers it once when Claude names it only in the result", async () => {
    const chat = await fixture([async function* ({ first, nextPrompt, delivered }) {
      yield claudeSessionState("running");
      const followUp = await nextPrompt();
      await delivered;
      yield answer("Both done.", [first, followUp]);
      yield claudeSessionState("idle");
    }]);
    await chat.running();
    await chat.deliver("a direct follow-up");
    await eventually(() => expect(chat.store.agentTurn(chat.initial.turn.id).status).toBe("completed"));
    await chat.settle();

    expect(chat.sentFollowUps()).toBe(1);
    expect(chat.launches()).toBe(1);
    expect(chat.unreadFollowUps()).toEqual([]);
  });

  it("sends it as the next turn, once, when Claude discards it unread", async () => {
    const chat = await fixture([async function* ({ first, nextPrompt }) {
      yield lifecycle(first, "started");
      yield claudeSessionState("running");
      const followUp = await nextPrompt();
      yield lifecycle(followUp, "queued");
      yield answer("First done.", [first]);
      yield lifecycle(followUp, "discarded");
      yield claudeSessionState("idle");
    }]);
    await chat.running();
    await chat.deliver("a direct follow-up");
    await eventually(() => expect(chat.launches()).toBe(2));
    await chat.settle();

    expect(chat.launches()).toBe(2);
    expect(chat.sentFollowUps()).toBe(2);
    expect(chat.store.latestAgentTurnForConversation(chat.conversation.id)?.status).toBe("completed");
    expect(chat.store.queuedMessages.list(chat.conversation.id)).toEqual([]);
  });

  it("says nothing about unconfirmed delivery when the chat stops after Claude read it", async () => {
    let read!: () => void;
    const followUpRead = new Promise<void>((resolve) => { read = resolve; });
    const chat = await fixture([async function* ({ first, nextPrompt, aborted }) {
      yield lifecycle(first, "started");
      yield claudeSessionState("running");
      const followUp = await nextPrompt();
      yield lifecycle(followUp, "started");
      read();
      await aborted;
    }]);
    await chat.running();
    await chat.deliver("a direct follow-up");
    await followUpRead;
    await eventually(() => expect(chat.unreadFollowUps()).toEqual([]));
    chat.controller.cancel(chat.conversation.id);
    await eventually(() => expect(chat.store.agentTurn(chat.initial.turn.id).status).toBe("cancelled"));
    await chat.settle();

    const titles = databaseOf(chat.store).prepare("SELECT title FROM activities WHERE conversation_id = ?")
      .all(chat.conversation.id) as { title: string }[];
    expect(titles.map(({ title }) => title)).not.toContain("Steer delivery not confirmed");
    expect(chat.sentFollowUps()).toBe(1);
  });

  it("delivers it once after the chat restarts on a fresh Claude session", async () => {
    const freshSessionId = randomUUID();
    const chat = await fixture([
      plainTurn,
      async function* () {
        yield { type: "result", subtype: "error_during_execution", is_error: true, num_turns: 0, duration_ms: 1,
          duration_api_ms: 0, total_cost_usd: 0, permission_denials: [], modelUsage: {}, uuid: randomUUID(),
          session_id: CLAUDE_PROTOCOL_SESSION_ID,
          errors: [`No conversation found with session ID: ${CLAUDE_PROTOCOL_SESSION_ID}`] } as unknown as SDKMessage;
      },
      async function* (context) {
        for await (const message of foldsFollowUpMidTurn(context)) yield { ...message, session_id: freshSessionId } as SDKMessage;
      },
    ]);
    await eventually(() => expect(chat.store.agentTurn(chat.initial.turn.id).status).toBe("completed"));
    await chat.settle();
    const resumed = chat.controller.queue({ conversationId: chat.conversation.id, content: "Continue." });
    expect(chat.controller.start(resumed.turn.id)).toBe(true);
    await eventually(() => expect(chat.launches()).toBe(3));
    await eventually(() => expect(chat.store.agentTurn(resumed.turn.id).status).toBe("running"));
    await chat.deliver("a direct follow-up");
    await eventually(() => expect(chat.store.agentTurn(resumed.turn.id).status).toBe("completed"));
    await chat.settle();

    expect(chat.resumedSessions).toEqual([undefined, CLAUDE_PROTOCOL_SESSION_ID, undefined]);
    expect(chat.sentFollowUps()).toBe(1);
    expect(chat.launches()).toBe(3);
    expect(chat.store.orchestration.runControl.listUnreadAcceptedSteers(resumed.turn.runId)).toEqual([]);
  });
});
