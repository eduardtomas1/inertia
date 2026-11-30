export interface NativeAgentRef {
  ownerConversationId: string;
  traceId: string;
}

export type NativeAgentSurface = `subagent:${string}`;

export type OpenNativeAgent = (ref: NativeAgentRef) => boolean;

export const NATIVE_AGENT_TAB_PREFIX = "subagent:";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const NATIVE_AGENT_ID = new RegExp(`^${UUID}$`, "iu");
const NATIVE_AGENT_TAB = new RegExp(`^${NATIVE_AGENT_TAB_PREFIX}(${UUID}):(${UUID})$`, "iu");

export function isNativeAgentRef(ref: NativeAgentRef): boolean {
  return NATIVE_AGENT_ID.test(ref.ownerConversationId) && NATIVE_AGENT_ID.test(ref.traceId);
}

export function nativeAgentTabId(ref: NativeAgentRef): NativeAgentSurface {
  return `${NATIVE_AGENT_TAB_PREFIX}${ref.ownerConversationId}:${ref.traceId}`;
}

export function nativeAgentRefFromTab(tabId: string | null): NativeAgentRef | null {
  if (!tabId) return null;
  const match = NATIVE_AGENT_TAB.exec(tabId);
  return match ? { ownerConversationId: match[1]!, traceId: match[2]! } : null;
}

export function sameNativeAgent(left: NativeAgentRef | null, right: NativeAgentRef | null): boolean {
  return left !== null && right !== null
    && left.ownerConversationId === right.ownerConversationId
    && left.traceId === right.traceId;
}
