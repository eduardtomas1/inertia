import type { JSX } from "react";

import type { NativeAgentPaneProps } from "./nativeAgentHost";
import { lazySurface } from "../lazySurface";
import { failedNotice } from "../surfaceFailure";

const loadNativeAgentPane = () => import("./NativeAgentPane");

const LazyNativeAgentPane = lazySurface(async () => ({
  default: (await loadNativeAgentPane()).NativeAgentPane,
}), failedNotice("The agent"));

export function prefetchNativeAgentPane(): void {
  void loadNativeAgentPane();
}

export function nativeAgentPaneElement(props: NativeAgentPaneProps): JSX.Element {
  return <LazyNativeAgentPane key={`${props.agent.ownerConversationId}:${props.agent.traceId}`} {...props} />;
}
