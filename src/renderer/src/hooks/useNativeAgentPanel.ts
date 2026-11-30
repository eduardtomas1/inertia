import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AgentTurn, ServerEvent, SubagentTrace } from "@shared/contracts";

import type { WorkspaceToolScene } from "../components/WorkspaceScene";
import type { DelegatedAgentTabView } from "../components/delegated-agents/delegatedAgentTabs";
import type { DelegatedAgentEntry } from "../components/orchestration/delegated-agents-model";
import {
  createNativeAgentHostStore,
  type NativeAgentForeignHost,
  type NativeAgentHost,
} from "../components/native-agents/nativeAgentHost";
import {
  mergeNativeAgentTraces,
  nativeAgentRows,
  nativeAgentTabView,
  type NativeAgentSource,
} from "../components/native-agents/nativeAgentsModel";
import { withNativeAgentTools } from "../components/native-agents/nativeAgentToolScene";
import {
  isNativeAgentRef,
  nativeAgentTabId,
  type NativeAgentRef,
  type OpenNativeAgent,
} from "../components/native-agents/native-agents-contract";
import type { CommandWithoutId } from "../lib/runtimeCommands";
import { activeRightPanelNativeAgent, nativeAgentSurface, openNativeAgentPanelSurface } from "../utils/nativeAgentPanel";
import type { WorkspacePanelActions } from "./useWorkspaceLayout";

const NO_TRACES: readonly SubagentTrace[] = [];
const NO_TURNS: readonly AgentTurn[] = [];

export interface NativeAgentPanelInput {
  hostConversationId: string | null;
  listed: readonly SubagentTrace[] | undefined;
  traces: readonly SubagentTrace[] | undefined;
  turns: readonly AgentTurn[] | undefined;
  loaded: boolean;
  layout: Pick<WorkspacePanelActions, "panel" | "updatePanel" | "activateSurface">;
  panelAvailable: boolean;
  visible: boolean;
  request: (command: CommandWithoutId) => Promise<ServerEvent>;
  openConversation: ((conversationId: string) => boolean) | null;
  foreign: NativeAgentForeignHost | null;
}

export interface NativeAgentPanel {
  rows: readonly DelegatedAgentEntry[];
  open: OpenNativeAgent | undefined;
  decorateTools: (tools: WorkspaceToolScene | null) => WorkspaceToolScene | null;
}

export function useNativeAgentPanel({
  hostConversationId,
  listed,
  traces = NO_TRACES,
  turns = NO_TURNS,
  loaded,
  layout,
  panelAvailable,
  visible,
  request,
  openConversation,
  foreign,
}: NativeAgentPanelInput): NativeAgentPanel {
  const source = useMemo<NativeAgentSource>(() => ({
    ownerConversationId: hostConversationId ?? "",
    ...mergeNativeAgentTraces(hostConversationId ?? "", hostConversationId ? listed : NO_TRACES, hostConversationId ? traces : NO_TRACES),
    turns,
  }), [hostConversationId, listed, traces, turns]);
  const rows = useMemo(() => hostConversationId ? nativeAgentRows(source) : [], [hostConversationId, source]);
  const { updatePanel, activateSurface } = layout;
  const latest = useRef({ panelAvailable, updatePanel });
  latest.current = { panelAvailable, updatePanel };
  const open = useCallback<OpenNativeAgent>((ref) => {
    if (!latest.current.panelAvailable || !isNativeAgentRef(ref)) return false;
    latest.current.updatePanel((state) => openNativeAgentPanelSurface(state, ref));
    return true;
  }, []);
  const [described, setDescribed] = useState<ReadonlyMap<string, DelegatedAgentTabView>>(() => new Map());
  const describe = useCallback((ref: NativeAgentRef, view: DelegatedAgentTabView) => {
    const key = nativeAgentTabId(ref);
    setDescribed((current) => {
      const known = current.get(key);
      if (known && known.title === view.title && known.status === view.status && known.providerId === view.providerId) return current;
      return new Map(current).set(key, view);
    });
  }, []);
  const byId = useMemo(() => new Map(source.traces.map((trace) => [trace.id, trace])), [source]);
  const resolve = useCallback((ref: NativeAgentRef): DelegatedAgentTabView => {
    if (ref.ownerConversationId === hostConversationId) {
      const trace = byId.get(ref.traceId);
      if (trace) return nativeAgentTabView(trace);
    }
    return described.get(nativeAgentTabId(ref)) ?? nativeAgentTabView(null);
  }, [byId, described, hostConversationId]);
  const onActivate = useCallback((ref: NativeAgentRef) => activateSurface(nativeAgentSurface(ref)), [activateSurface]);
  const hostValue = useMemo<NativeAgentHost>(() => ({
    hostConversationId: hostConversationId ?? "",
    source,
    loaded,
    visible,
    request,
    openNativeAgent: open,
    openConversation,
    describe,
    foreign,
  }), [describe, foreign, hostConversationId, loaded, open, openConversation, request, source, visible]);
  const [host] = useState(() => createNativeAgentHostStore(hostValue));
  host.set(hostValue);
  useLayoutEffect(() => host.publish());
  const activeAgent = activeRightPanelNativeAgent(layout.panel);
  const decorateTools = useCallback((tools: WorkspaceToolScene | null) => withNativeAgentTools(tools, {
    activeAgent,
    tabs: { resolve, onActivate },
    host: panelAvailable && hostConversationId ? host : null,
  }), [activeAgent, host, hostConversationId, onActivate, panelAvailable, resolve]);
  return useMemo(() => ({
    rows,
    open: panelAvailable ? open : undefined,
    decorateTools,
  }), [decorateTools, open, panelAvailable, rows]);
}
