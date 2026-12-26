import { describe, expect, it } from "vitest";

import {
  boundPrivateConnectProjection,
  conditionalProjectionResponse,
} from "../../../src/server/private-connect/projection-response";
import {
  PRIVATE_CONNECT_RUNTIME_LIMITS,
  type PrivateConnectRuntimeAuthorization,
  type PrivateConnectRuntimeConversation,
  type PrivateConnectRuntimeResponse,
} from "../../../src/shared/private-connect/runtime-contract";

const REQUEST_ID = "6bbd21ad-3f1a-4e6f-8a86-2e3f0c3f5c11";

type StateResponse = Extract<PrivateConnectRuntimeResponse, { ok: true }> & {
  result: { kind: "state" };
};

function subject(conversationIds: string[] = ["conversation-0"]): PrivateConnectRuntimeAuthorization {
  return {
    deviceId: "09400fa3-32c0-4d8d-8d17-e8ea0a4f6937",
    sessionId: "7f0c11aa-9ee8-4e3c-8f8f-0907e31b389e",
    scopes: ["view"],
    projectIds: ["project"],
    grants: [{ projectId: "project", conversationIds, includeFutureConversations: false, legacyProjectWide: false }],
    grantVersion: 1,
    expiresAt: "2030-01-02T00:00:00.000Z",
  };
}

function conversation(index: number): PrivateConnectRuntimeConversation {
  return {
    id: `conversation-${index}`,
    projectId: "project",
    title: "t".repeat(240),
    providerLabel: "Provider",
    runId: null,
    status: "idle",
    pendingLocalApproval: false,
    promptSafety: { supported: true, headline: "Safe", explanation: "e".repeat(600) },
    updatedAt: new Date(Date.UTC(2030, 0, 1, 0, 0, index)).toISOString(),
  };
}

function stateResponse(count: number, generatedAt = "2030-01-01T00:00:00.000Z"): StateResponse {
  const conversations = Array.from({ length: count }, (_, index) => conversation(index));
  return {
    type: "response",
    requestId: REQUEST_ID,
    ok: true,
    result: {
      kind: "state",
      state: {
        generatedAt,
        projects: [{ id: "project", name: "Project" }],
        conversations: conversations.toReversed(),
        runs: conversations.map(({ id }) => ({ id: `run-${id}`, conversationId: id, label: "Run", status: "running" as const })),
      },
    },
  };
}

function bytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

describe("boundPrivateConnectProjection", () => {
  it("leaves a response that fits the budget intact apart from ordering it oldest first", () => {
    const response = boundPrivateConnectProjection(stateResponse(3)) as StateResponse;
    expect(response.result.state.conversations.map(({ id }) => id)).toEqual(["conversation-0", "conversation-1", "conversation-2"]);
    expect(response.result.state.runs).toHaveLength(3);
  });

  it("keeps the newest conversations and only their runs when the response is over budget", () => {
    const count = 400;
    const response = boundPrivateConnectProjection(stateResponse(count)) as StateResponse;
    const { conversations, runs } = response.result.state;
    expect(bytes(response)).toBeLessThanOrEqual(PRIVATE_CONNECT_RUNTIME_LIMITS.plaintextBytes);
    expect(conversations.length).toBeGreaterThan(0);
    expect(conversations.length).toBeLessThan(count);
    expect(conversations.at(-1)?.id).toBe(`conversation-${count - 1}`);
    const kept = new Set(conversations.map(({ id }) => id));
    expect(runs.every(({ conversationId }) => conversationId !== null && kept.has(conversationId))).toBe(true);
  });

  it("passes failures through untouched", () => {
    const failure: PrivateConnectRuntimeResponse = { type: "response", requestId: REQUEST_ID, ok: false, code: "forbidden", message: "No" };
    expect(boundPrivateConnectProjection(failure)).toBe(failure);
  });
});

describe("conditionalProjectionResponse", () => {
  const request = (ifNoneMatch?: string | null) => ({ type: "state.get" as const, requestId: REQUEST_ID, ...(ifNoneMatch === undefined ? {} : { ifNoneMatch }) });

  function validatorFor(authorization: PrivateConnectRuntimeAuthorization, response: StateResponse): string {
    const stamped = conditionalProjectionResponse(authorization, request(null), response) as StateResponse;
    const { validator } = stamped.result;
    if (!validator) throw new Error("No validator");
    return validator;
  }

  it("does not stamp a validator when the request carries no condition", () => {
    const response = stateResponse(1);
    expect(conditionalProjectionResponse(subject(), request(), response)).toBe(response);
    expect(response.result.validator).toBeUndefined();
  });

  it("answers not-modified when the validator still matches", () => {
    const validator = validatorFor(subject(), stateResponse(1));
    const later = stateResponse(1, "2030-01-01T00:05:00.000Z");
    expect(conditionalProjectionResponse(subject(), request(validator), later)).toEqual({
      type: "response",
      requestId: REQUEST_ID,
      ok: true,
      result: { kind: "not-modified", validator, checkedAt: "2030-01-01T00:05:00.000Z", resource: { kind: "state" } },
    });
  });

  it("returns the projection with a new validator when the content changed", () => {
    const validator = validatorFor(subject(), stateResponse(1));
    const changed = stateResponse(2);
    expect(conditionalProjectionResponse(subject(), request(validator), changed)).toBe(changed);
    expect(changed.result.validator).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(changed.result.validator).not.toBe(validator);
  });

  it("ties the validator to the device's grants", () => {
    expect(validatorFor(subject(["conversation-0"]), stateResponse(1)))
      .not.toBe(validatorFor(subject(["conversation-0", "conversation-1"]), stateResponse(1)));
  });

  it("ignores the order grants list their conversations in", () => {
    expect(validatorFor(subject(["conversation-0", "conversation-1"]), stateResponse(1)))
      .toBe(validatorFor(subject(["conversation-1", "conversation-0"]), stateResponse(1)));
  });
});
