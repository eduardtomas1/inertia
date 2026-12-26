import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  commandMayChangeWorkspaceAuthority,
  useWorkspaceAuthority,
} from "../../src/renderer/src/hooks/useWorkspaceAuthority";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import type { MessageSendAcceptance, ServerEvent } from "../../src/shared/contracts";
import { deferred } from "./composer-fixtures";

const ok: ServerEvent = { type: "request.ok", requestId: "command" };
const select = { type: "conversation.select", payload: { conversationId: "next" } } as CommandWithoutId;
const pin = { type: "conversation.update", payload: { conversationId: "next", pinned: true } } as CommandWithoutId;

function authority(run = vi.fn(async (_key: string, _command: CommandWithoutId) => ok)) {
  const sendMessageToConversation = vi.fn(async () => null as MessageSendAcceptance | null);
  const { result } = renderHook(() => useWorkspaceAuthority({ run, sendMessageToConversation }, null));
  return { run, sendMessageToConversation, current: result.current };
}

describe("workspace authority", () => {
  it.each([
    ["project.create", {}, true],
    ["project.select", {}, true],
    ["project.remove", {}, true],
    ["conversation.select", {}, true],
    ["conversation.archive", {}, true],
    ["conversation.delete", {}, true],
    ["conversation.create", {}, true],
    ["conversation.create", { activate: false }, false],
    ["conversation.update", {}, false],
    ["project.update", {}, false],
  ])("knows whether %s %o can replace the active workspace", (type, payload, expected) => {
    expect(commandMayChangeWorkspaceAuthority({ type, payload } as unknown as CommandWithoutId)).toBe(expected);
  });

  it("supersedes pending navigation only for commands that can replace the active workspace", async () => {
    const { current, run } = authority();
    await act(async () => { await current.runUserCommand("pin", pin, { reportError: false }); });
    expect(current.selectionGenerationRef.current).toBe(0);
    expect(run).toHaveBeenLastCalledWith("pin", pin, { reportError: false });
    await act(async () => { await current.runUserCommand("select", select); });
    expect(current.selectionGenerationRef.current).toBe(1);
  });

  it("holds a message that opens its chat until earlier navigation has finished", async () => {
    const pending = deferred<ServerEvent>();
    const { current, sendMessageToConversation } = authority(vi.fn(() => pending.promise));
    let selection!: Promise<ServerEvent>;
    let background!: Promise<unknown>;
    let opening!: Promise<unknown>;
    await act(async () => {
      selection = current.runUserCommand("select", select);
      opening = current.sendMessage("opening", "Hello", []);
      background = current.sendMessage("background", "Hello", [], undefined, false);
      await background;
    });
    expect(sendMessageToConversation.mock.calls).toEqual([["background", "Hello", [], undefined, false]]);
    expect(current.selectionGenerationRef.current).toBe(2);
    await act(async () => {
      pending.resolve(ok);
      await Promise.all([selection, opening]);
    });
    expect(sendMessageToConversation.mock.calls[1]).toEqual(["opening", "Hello", []]);
  });
});
