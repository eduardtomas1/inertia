import { createHash } from "node:crypto";

import {
  PRIVATE_CONNECT_RUNTIME_LIMITS,
  type PrivateConnectRuntimeAuthorization,
  type PrivateConnectRuntimeProjectionValidator,
  type PrivateConnectRuntimeRequest,
  type PrivateConnectRuntimeResponse,
} from "../../shared/private-connect/runtime-contract";
import { trimPrivateConnectQueueToBudget } from "./queue-gateway";

export function boundPrivateConnectProjection(
  response: PrivateConnectRuntimeResponse,
): PrivateConnectRuntimeResponse {
  if (!response.ok) return response;
  if (response.result.kind === "state") {
    const { state } = response.result;
    state.conversations.sort(
      (left, right) =>
        Date.parse(left.updatedAt) - Date.parse(right.updatedAt),
    );
    keepNewestWithinBudget(response, state.runs, 0, (items) => {
      state.runs = items;
    });
    keepNewestWithinBudget(response, state.conversations, 0, (items) => {
      state.conversations = items;
    });
    keepNewestWithinBudget(response, state.projects, 0, (items) => {
      state.projects = items;
    });
    const conversations = new Set(
      state.conversations.map(({ id }) => id),
    );
    state.runs = state.runs.filter(
      ({ conversationId }) =>
        conversationId === null || conversations.has(conversationId),
    );
    return response;
  }
  if (response.result.kind !== "conversation") return response;
  const { detail } = response.result;
  keepNewestWithinBudget(response, detail.activities, 0, (items) => {
    detail.activities = items;
  });
  keepNewestWithinBudget(response, detail.subagents, 0, (items) => {
    detail.subagents = items;
  });
  keepNewestWithinBudget(
    response,
    detail.messages,
    detail.messages.length > 0 ? 1 : 0,
    (items) => {
      detail.messages = items;
    },
  );
  const newestMessage = detail.messages[0];
  if (
    newestMessage
    && privateConnectBytes(response) > PRIVATE_CONNECT_RUNTIME_LIMITS.plaintextBytes
  ) {
    const content = newestMessage.content;
    let low = 0;
    let high = content.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      newestMessage.content = content.slice(0, middle);
      if (privateConnectBytes(response) <= PRIVATE_CONNECT_RUNTIME_LIMITS.plaintextBytes) low = middle;
      else high = middle - 1;
    }
    newestMessage.content = content.slice(0, low);
  }
  trimPrivateConnectQueueToBudget(
    response,
    privateConnectBytes,
    PRIVATE_CONNECT_RUNTIME_LIMITS.plaintextBytes,
  );
  return response;
}

export function conditionalProjectionResponse(
  subject: PrivateConnectRuntimeAuthorization,
  request: Extract<PrivateConnectRuntimeRequest, { type: "state.get" | "conversation.get" }>,
  response: PrivateConnectRuntimeResponse,
): PrivateConnectRuntimeResponse {
  if (request.ifNoneMatch === undefined || !response.ok) return response;
  const { result } = response;
  if (result.kind !== "state" && result.kind !== "conversation") {
    return response;
  }
  const projection = result.kind === "state" ? result.state : result.detail;
  const { generatedAt, ...content } = projection;
  const validator = projectionValidator(subject, request, content);
  result.validator = validator;
  if (request.ifNoneMatch !== validator) return response;
  return {
    type: "response",
    requestId: request.requestId,
    ok: true,
    result: {
      kind: "not-modified",
      validator,
      checkedAt: generatedAt,
      resource: request.type === "state.get"
        ? { kind: "state" }
        : {
            kind: "conversation",
            conversationId: request.conversationId,
          },
    },
  };
}

function projectionValidator(
  subject: PrivateConnectRuntimeAuthorization,
  request: Extract<PrivateConnectRuntimeRequest, { type: "state.get" | "conversation.get" }>,
  content: object,
): PrivateConnectRuntimeProjectionValidator {
  const authority = {
    deviceId: subject.deviceId,
    scopes: [...subject.scopes].sort(),
    projectIds: [...subject.projectIds].sort(),
    grants: [...subject.grants]
      .map((grant) => ({
        ...grant,
        conversationIds: [...grant.conversationIds].sort(),
      }))
      .sort((left, right) => left.projectId.localeCompare(right.projectId, "en")),
    grantVersion: subject.grantVersion,
    expiresAt: subject.expiresAt,
  };
  return createHash("sha256")
    .update("inertia-private-connect-projection-v1\0", "utf8")
    .update(JSON.stringify({
      resource: request.type === "state.get"
        ? { kind: "state" }
        : {
            kind: "conversation",
            conversationId: request.conversationId,
          },
      authority,
      content,
    }), "utf8")
    .digest("base64url") as PrivateConnectRuntimeProjectionValidator;
}

function keepNewestWithinBudget<T>(
  response: PrivateConnectRuntimeResponse,
  items: T[],
  minimum: number,
  update: (items: T[]) => void,
): void {
  if (
    privateConnectBytes(response) <= PRIVATE_CONNECT_RUNTIME_LIMITS.plaintextBytes
    || items.length <= minimum
  ) return;
  const original = items;
  let low = minimum;
  let high = original.length;
  update(newestSuffix(original, minimum));
  if (privateConnectBytes(response) > PRIVATE_CONNECT_RUNTIME_LIMITS.plaintextBytes) return;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    update(newestSuffix(original, middle));
    if (privateConnectBytes(response) <= PRIVATE_CONNECT_RUNTIME_LIMITS.plaintextBytes) low = middle;
    else high = middle - 1;
  }
  update(newestSuffix(original, low));
}

function newestSuffix<T>(items: T[], count: number): T[] {
  return count === 0 ? [] : items.slice(-count);
}

function privateConnectBytes(value: unknown): number {
  return new TextEncoder().encode(
    typeof value === "string" ? value : JSON.stringify(value),
  ).byteLength;
}
