import { lazy, type JSX } from "react";

import type { NativeAgentPaneProps } from "./nativeAgentHost";

const loadNativeAgentPane = () => import("./NativeAgentPane");

const LazyNativeAgentPane = lazy(async () => ({
  default: (await loadNativeAgentPane()).NativeAgentPane,
}));

export function prefetchNativeAgentPane(): void {
  void loadNativeAgentPane();
}

export function nativeAgentPaneElement(props: NativeAgentPaneProps): JSX.Element {
  return <LazyNativeAgentPane key={`${props.agent.ownerConversationId}:${props.agent.traceId}`} {...props} />;
}
