import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import { ErpBuildPolicyService } from "../../src/server/erp/erp-build-policy-service";
import { createErpBuildCommandHandler } from "../../src/server/runtime/commands/erp-build-commands";
import type { ServerEvent } from "../../src/shared/contracts";
import { clientCommandSchema } from "../../src/shared/contracts/client-command";
import { parseServerEvent } from "../../src/shared/contracts/server-event-schema";
import { isErpBuildControlState } from "../../src/shared/erp-build-policy";

const REQUEST = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const directories: string[] = [];
const stores: RuntimeStore[] = [];

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("ERP build command contracts", () => {
  it("accepts only a known policy for a conversation identity", () => {
    const parse = (command: unknown) => clientCommandSchema.safeParse(command).success;
    expect(parse({ type: "conversation.erp-builds.get", requestId: REQUEST, payload: { conversationId: CONVERSATION } })).toBe(true);
    expect(parse({ type: "conversation.erp-builds.set", requestId: REQUEST, payload: { conversationId: CONVERSATION, policy: "user-runs" } })).toBe(true);
    expect(parse({ type: "conversation.erp-builds.set", requestId: REQUEST, payload: { conversationId: CONVERSATION, policy: "agent-runs" } })).toBe(true);
    expect(parse({ type: "conversation.erp-builds.set", requestId: REQUEST, payload: { conversationId: CONVERSATION, policy: "always" } })).toBe(false);
    expect(parse({ type: "conversation.erp-builds.set", requestId: REQUEST, payload: { conversationId: CONVERSATION } })).toBe(false);
    expect(parse({ type: "conversation.erp-builds.get", requestId: REQUEST, payload: { conversationId: CONVERSATION, fresh: true } })).toBe(true);
    expect(parse({ type: "conversation.erp-builds.get", requestId: REQUEST, payload: { conversationId: CONVERSATION, fresh: false } })).toBe(false);
    expect(parse({ type: "conversation.erp-builds.get", requestId: REQUEST, payload: { conversationId: "../other" } })).toBe(false);
    expect(parse({ type: "conversation.erp-builds.get", requestId: REQUEST, payload: { conversationId: CONVERSATION, policy: "user-runs" } })).toBe(false);
  });

  it("validates the result the runtime sends back", () => {
    const state = { conversationId: CONVERSATION, workspace: "etendo", policy: "user-runs", source: "default", applies: true };
    const event = (value: unknown) => ({ type: "request.result", requestId: REQUEST, result: { kind: "conversation.erp-builds", state: value } });
    expect(() => parseServerEvent(event(state))).not.toThrow();
    expect(() => parseServerEvent(event({ ...state, workspace: null, source: "parent" }))).not.toThrow();
    for (const invalid of [
      { ...state, policy: "always" },
      { ...state, workspace: "odoo" },
      { ...state, source: "project" },
      { ...state, applies: "yes" },
      { ...state, extra: true },
      { ...state, conversationId: "" },
      null,
    ]) {
      expect(isErpBuildControlState(invalid)).toBe(false);
      expect(() => parseServerEvent(event(invalid))).toThrow();
    }
  });
});

describe("createErpBuildCommandHandler", () => {
  function setup() {
    const directory = mkdtempSync(join(tmpdir(), "inertia-erp-commands-"));
    directories.push(directory);
    writeFileSync(join(directory, "build.gradle"), "plugins { id 'com.etendoerp.gradleplugin' }\n");
    const store = new RuntimeStore(join(directory, "runtime.sqlite"), directory);
    stores.push(store);
    const project = store.createProject("ERP", directory);
    const conversation = store.createConversation(project.id, "ERP chat");
    const sent: ServerEvent[] = [];
    const handler = createErpBuildCommandHandler({
      store,
      erpBuildPolicies: new ErpBuildPolicyService(store),
      send: (_socket, event) => sent.push(event),
    });
    return { store, conversation, sent, handler };
  }

  it("reads and sets a chat's policy and answers with its state", async () => {
    const { conversation, sent, handler } = setup();
    const socket = {} as never;
    expect(await handler(socket, {
      type: "conversation.erp-builds.get", requestId: REQUEST, payload: { conversationId: conversation.id },
    })).toBe("handled");
    expect(await handler(socket, {
      type: "conversation.erp-builds.set", requestId: REQUEST, payload: { conversationId: conversation.id, policy: "agent-runs" },
    })).toBe("handled");
    expect(sent.map((event) => event.type === "request.result" ? event.result : null)).toEqual([
      { kind: "conversation.erp-builds", state: { conversationId: conversation.id, workspace: "etendo", policy: "user-runs", source: "default", applies: true } },
      { kind: "conversation.erp-builds", state: { conversationId: conversation.id, workspace: "etendo", policy: "agent-runs", source: "conversation", applies: true } },
    ]);
  });

  it("reuses a recent workspace detection unless a fresh read is asked for", async () => {
    const calls: Array<{ fresh?: boolean }> = [];
    const handler = createErpBuildCommandHandler({
      store: { conversation: () => ({}) } as never,
      erpBuildPolicies: {
        state: (conversationId: string, options: { fresh?: boolean } = {}) => {
          calls.push(options);
          return { conversationId, workspace: null, policy: "user-runs", source: "default", applies: false };
        },
        set: () => { throw new Error("unexpected"); },
      } as never,
      send: () => undefined,
    });
    await handler({} as never, { type: "conversation.erp-builds.get", requestId: REQUEST, payload: { conversationId: CONVERSATION } });
    await handler({} as never, { type: "conversation.erp-builds.get", requestId: REQUEST, payload: { conversationId: CONVERSATION, fresh: true } });
    expect(calls).toEqual([{ fresh: false }, { fresh: true }]);
  });

  it("refuses an unknown conversation before writing anything", async () => {
    const { store, sent, handler } = setup();
    await expect(handler({} as never, {
      type: "conversation.erp-builds.set", requestId: REQUEST, payload: { conversationId: CONVERSATION, policy: "agent-runs" },
    })).rejects.toThrow();
    expect(sent).toEqual([]);
    expect(store.erpBuildPolicies.resolve(CONVERSATION).source).toBe("default");
  });

  it("does not handle other commands", async () => {
    const { handler } = setup();
    expect(await handler({} as never, { type: "conversation.unsettle", requestId: REQUEST, payload: { conversationId: CONVERSATION } } as never))
      .toBe("not-handled");
  });
});
