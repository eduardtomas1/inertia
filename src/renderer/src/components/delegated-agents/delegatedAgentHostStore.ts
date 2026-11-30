import type { DelegatedAgentHost, DelegatedAgentHostStore } from "./delegatedAgentPaneTypes";

export interface WritableDelegatedAgentHostStore extends DelegatedAgentHostStore {
  set: (host: DelegatedAgentHost) => void;
  publish: () => void;
}

export function createDelegatedAgentHostStore(initial: DelegatedAgentHost): WritableDelegatedAgentHostStore {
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
