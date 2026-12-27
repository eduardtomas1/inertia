import type { JSX } from "react";

import type { DelegatedAgentPaneProps } from "./delegatedAgentPaneTypes";
import { lazySurface } from "../lazySurface";
import { failedNotice } from "../surfaceFailure";

const loadDelegatedAgentPane = () => import("./DelegatedAgentPane");

const LazyDelegatedAgentPane = lazySurface(async () => ({
  default: (await loadDelegatedAgentPane()).DelegatedAgentPane,
}), failedNotice("The agent"));

export function prefetchDelegatedAgentPane(): void {
  void loadDelegatedAgentPane();
}

export function delegatedAgentPaneElement(props: DelegatedAgentPaneProps): JSX.Element {
  return <LazyDelegatedAgentPane key={props.childConversationId} {...props} />;
}
