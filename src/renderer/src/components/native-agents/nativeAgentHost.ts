import type { ServerEvent } from "@shared/contracts";
import type { CommandWithoutId } from "../../lib/runtimeCommands";
import type { SplitPaneOwner } from "../../utils/splitLayout";
import type { DelegatedAgentSceneShared } from "../delegated-agents/delegatedAgentPaneTypes";
import type { DelegatedAgentTabView } from "../delegated-agents/delegatedAgentTabs";
import type { NativeAgentRef, OpenNativeAgent } from "./native-agents-contract";
import type { NativeAgentSource } from "./nativeAgentsModel";

export interface NativeAgentForeignHost {
  shared: DelegatedAgentSceneShared;
  paneOwner: SplitPaneOwner;
}

export interface NativeAgentHost {
  hostConversationId: string;
  source: NativeAgentSource;
  loaded: boolean;
  visible: boolean;
  request: (command: CommandWithoutId) => Promise<ServerEvent>;
  openNativeAgent: OpenNativeAgent;
  openConversation: ((conversationId: string) => boolean) | null;
  describe: (ref: NativeAgentRef, view: DelegatedAgentTabView) => void;
  foreign: NativeAgentForeignHost | null;
}

export interface NativeAgentHostStore {
  get: () => NativeAgentHost;
  subscribe: (listener: () => void) => () => void;
}

export interface WritableNativeAgentHostStore extends NativeAgentHostStore {
  set: (host: NativeAgentHost) => void;
  publish: () => void;
}

export interface NativeAgentPaneProps {
  agent: NativeAgentRef;
  host: NativeAgentHostStore;
}

export function createNativeAgentHostStore(initial: NativeAgentHost): WritableNativeAgentHostStore {
  let current = initial;
  let published = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => published,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (host) => {
      current = host;
    },
    publish: () => {
      if (published === current) return;
      published = current;
      for (const listener of listeners) listener();
    },
  };
}
