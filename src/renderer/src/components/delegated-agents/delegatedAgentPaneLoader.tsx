import { lazy, type JSX } from "react";

import type { DelegatedAgentPaneProps } from "./delegatedAgentPaneTypes";

const loadDelegatedAgentPane = () => import("./DelegatedAgentPane");

const LazyDelegatedAgentPane = lazy(async () => ({
  default: (await loadDelegatedAgentPane()).DelegatedAgentPane,
}));

export function prefetchDelegatedAgentPane(): void {
  void loadDelegatedAgentPane();
}

export function delegatedAgentPaneElement(props: DelegatedAgentPaneProps): JSX.Element {
  return <LazyDelegatedAgentPane key={props.childConversationId} {...props} />;
}
