import { useEffect, useMemo, useRef, useSyncExternalStore, type JSX } from "react";
import { ArrowUpLeft, Check, CircleX } from "lucide-react";
import type { SubagentTrace } from "@shared/contracts";
import { companionDetailSubscriptionOwner } from "@shared/runtime-detail-subscriptions";

import { useConversationProjection } from "../../hooks/useConversationProjection";
import { useDocumentVisibility } from "../../hooks/useDocumentPresence";
import { subscribeLiveElapsed } from "../SubagentElapsed";
import { LoadingMark } from "../ui";
import { DelegatedAgentIcon } from "../orchestration/DelegatedAgentIcon";
import { delegatedAgentElapsedMs, formatDelegatedAgentElapsed } from "../orchestration/delegated-agents-model";
import type { NativeAgentForeignHost, NativeAgentHost, NativeAgentPaneProps } from "./nativeAgentHost";
import type { NativeAgentRef } from "./native-agents-contract";
import { mergeNativeAgentTraces, nativeAgentChildren, type NativeAgentSource } from "./nativeAgentsModel";
import { nativeAgentRow, nativeAgentTabView } from "./nativeAgentRows";
import {
  nativeAgentAnnouncement,
  nativeAgentBarStatus,
  nativeAgentUsageLabel,
  nativeAgentEffortLabel,
  nativeAgentModelLabel,
  nativeAgentParagraphs,
} from "./nativeAgentPresentation";
import { useNativeAgentText } from "./useNativeAgentText";
import "./NativeAgentPane.css";

const noop = (): void => undefined;
const NO_TRACES: readonly SubagentTrace[] = [];

interface NativeAgentViewProps {
  agent: NativeAgentRef;
  source: NativeAgentSource;
  loaded: boolean;
  host: NativeAgentHost;
}

function BarStatus({ trace }: { trace: SubagentTrace | null }): JSX.Element {
  const textRef = useRef<HTMLSpanElement>(null);
  const visible = useDocumentVisibility();
  const live = Boolean(trace?.isLive);
  useEffect(() => {
    if (!live || !visible) return;
    return subscribeLiveElapsed(() => {
      if (textRef.current) textRef.current.textContent = nativeAgentBarStatus(trace, Date.now());
    });
  }, [live, trace, visible]);
  return <span ref={textRef} className="native-agent-bar-status" aria-hidden="true">{nativeAgentBarStatus(trace, Date.now())}</span>;
}

export function NativeAgentBar({ trace, onOpenParent }: {
  trace: SubagentTrace | null;
  onOpenParent: (() => void) | null;
}): JSX.Element {
  const effort = nativeAgentEffortLabel(trace);
  const usage = nativeAgentUsageLabel(trace);
  return (
    <div className="native-agent-bar" data-native-agent-bar="">
      <div className="native-agent-bar-copy">
        <span className="native-agent-bar-lead">
          {trace && <DelegatedAgentIcon providerId={trace.providerId} size={16} />}
          <span className="native-agent-bar-model">{nativeAgentModelLabel(trace)}</span>
          {effort && <span className="native-agent-bar-effort">{effort}</span>}
          {usage && <span className="native-agent-bar-usage">{usage}</span>}
        </span>
        <BarStatus trace={trace} />
      </div>
      <span role="status" className="visually-hidden">{nativeAgentAnnouncement(trace)}</span>
      <span className="native-agent-bar-note">Runs on its own</span>
      {onOpenParent && (
        <button type="button" className="native-agent-bar-parent" onClick={onOpenParent}>
          <ArrowUpLeft size={14} aria-hidden="true" />
          <span>Open parent</span>
        </button>
      )}
    </div>
  );
}

function ChildElapsed({ trace, ownerConversationId }: { trace: SubagentTrace; ownerConversationId: string }): JSX.Element | null {
  const textRef = useRef<HTMLSpanElement>(null);
  const visible = useDocumentVisibility();
  const row = nativeAgentRow(trace, ownerConversationId, []);
  const live = row.status === "running" || row.status === "waiting";
  useEffect(() => {
    if (!live || !visible) return;
    return subscribeLiveElapsed(() => {
      const elapsed = delegatedAgentElapsedMs(row, Date.now());
      if (textRef.current && elapsed !== null) textRef.current.textContent = formatDelegatedAgentElapsed(elapsed);
    });
  }, [live, row, visible]);
  const elapsed = delegatedAgentElapsedMs(row, Date.now());
  return elapsed === null ? null : <span ref={textRef} className="native-agent-child-elapsed">{formatDelegatedAgentElapsed(elapsed)}</span>;
}

function StepIcon({ status }: { status: "running" | "completed" | "failed" }): JSX.Element {
  if (status === "completed") return <Check size={14} aria-hidden="true" />;
  if (status === "failed") return <CircleX size={14} aria-hidden="true" />;
  return <LoadingMark size={14} aria-hidden="true" />;
}

const STEP_WORDS = { running: "Running", completed: "Done", failed: "Failed" } as const;

function NativeAgentView({ agent, source, loaded, host }: NativeAgentViewProps): JSX.Element {
  const listed = useMemo(() => source.traces.find(({ id }) => id === agent.traceId) ?? null, [agent.traceId, source.traces]);
  const full = listed !== null && source.fullTraceIds.has(listed.id);
  const text = useNativeAgentText(agent, listed, full, host.request);
  const trace = useMemo(() => listed && text ? {
    ...listed,
    description: text.description ?? listed.description,
    progress: text.progress ?? listed.progress,
    result: text.result ?? listed.result,
    usage: text.usage ?? listed.usage,
    toolUseCount: text.toolUseCount ?? listed.toolUseCount,
    durationMs: text.durationMs ?? listed.durationMs,
  } : listed, [listed, text]);
  const children = useMemo(() => trace ? nativeAgentChildren(source.traces, trace.id) : [], [source.traces, trace]);
  const { describe } = host;
  const view = useMemo(() => nativeAgentTabView(trace), [trace]);
  useEffect(() => {
    if (trace) describe(agent, view);
  }, [agent, describe, trace, view]);
  const foreign = agent.ownerConversationId !== host.hostConversationId;
  const openConversation = host.openConversation;
  const onOpenParent = foreign && openConversation ? () => { openConversation(agent.ownerConversationId); } : null;
  if (!trace) {
    return loaded
      ? <p className="native-agent-missing" role="status">This agent is no longer available.</p>
      : <div className="workspace-tool-loading" aria-busy="true"><LoadingMark label="Loading agent" /></div>;
  }
  const live = trace.isLive;
  const task = nativeAgentParagraphs(trace.description);
  const reported = nativeAgentParagraphs(live ? trace.progress : trace.result ?? trace.progress);
  const failed = !live && (trace.status === "failed" || trace.status === "lost");
  const steps = trace.steps ?? [];
  return (
    <>
      <div className="native-agent-scroll">
        <ol className="native-agent-transcript" aria-label={`${view.title} transcript`}>
          {task.length > 0 && (
            <li className="native-agent-entry native-agent-prompt" aria-label="Task">
              {task.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
            </li>
          )}
          {steps.length > 0 && (
            <li className="native-agent-entry">
              <ul className="native-agent-steps" aria-label="Steps">
                {steps.map((step, index) => (
                  <li key={`${index}:${step.label}`} className="native-agent-step" data-step-status={step.status}>
                    <StepIcon status={step.status} />
                    <span className="native-agent-step-label">{step.label}</span>
                    <span className="visually-hidden">{STEP_WORDS[step.status]}</span>
                  </li>
                ))}
              </ul>
            </li>
          )}
          {children.length > 0 && (
            <li className="native-agent-entry">
              <ul className="native-agent-children" aria-label="Subagents">
                {children.map((child) => {
                  const row = nativeAgentRow(child, agent.ownerConversationId, []);
                  return (
                    <li key={child.id}>
                      <button
                        type="button"
                        className="native-agent-child"
                        data-agent-status={row.status}
                        onClick={() => host.openNativeAgent({ ownerConversationId: agent.ownerConversationId, traceId: child.id })}
                      >
                        <span className="native-agent-child-icon">
                          <DelegatedAgentIcon providerId={child.providerId} size={16} />
                          <span className="native-agent-child-dot" aria-hidden="true" />
                        </span>
                        <span className="native-agent-child-title">{row.title}</span>
                        <ChildElapsed trace={child} ownerConversationId={agent.ownerConversationId} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </li>
          )}
          {live && trace.activity && (
            <li className="native-agent-entry native-agent-activity">{trace.activity}</li>
          )}
          {reported.length > 0 && (
            <li className="native-agent-entry native-agent-answer" data-failed={failed || undefined}>
              {reported.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
            </li>
          )}
          {failed && reported.length === 0 && (
            <li className="native-agent-entry native-agent-answer" data-failed="">
              <p>The agent failed without a report.</p>
            </li>
          )}
        </ol>
      </div>
      <NativeAgentBar trace={trace} onOpenParent={onOpenParent} />
    </>
  );
}

function ForeignNativeAgentView({ agent, host, foreign }: {
  agent: NativeAgentRef;
  host: NativeAgentHost;
  foreign: NativeAgentForeignHost;
}): JSX.Element {
  const { connection, request, onTerminal } = foreign.shared;
  const projection = useConversationProjection({
    snapshot: connection.snapshot,
    status: connection.status,
    request,
    subscribe: connection.subscribe,
    targetConversationId: agent.ownerConversationId,
    subscriptionOwner: companionDetailSubscriptionOwner(foreign.paneOwner),
    pendingInteractions: connection.pendingInteractions,
    enabled: true,
    autoOpenPlan: false,
    onOpenPlan: noop,
    onTerminal,
  });
  const detail = projection.detail?.conversation.id === agent.ownerConversationId ? projection.detail : null;
  const settled = projection.detailState?.conversationId === agent.ownerConversationId
    && projection.detailState.state !== "loading";
  const source = useMemo<NativeAgentSource>(() => ({
    ownerConversationId: agent.ownerConversationId,
    ...mergeNativeAgentTraces(agent.ownerConversationId, detail?.agentTraces, detail ? projection.subagents : NO_TRACES),
    turns: projection.turns,
  }), [agent.ownerConversationId, detail, projection.subagents, projection.turns]);
  return <NativeAgentView agent={agent} source={source} loaded={Boolean(detail) || settled} host={host} />;
}

export function NativeAgentPane({ agent, host: store }: NativeAgentPaneProps): JSX.Element {
  const host = useSyncExternalStore(store.subscribe, store.get);
  const foreign = agent.ownerConversationId !== host.hostConversationId;
  return (
    <div
      className="native-agent-pane"
      data-native-agent-pane={agent.traceId}
      data-native-agent-owner={agent.ownerConversationId}
    >
      {!foreign ? (
        <NativeAgentView agent={agent} source={host.source} loaded={host.loaded} host={host} />
      ) : host.foreign ? (
        <ForeignNativeAgentView agent={agent} host={host} foreign={host.foreign} />
      ) : (
        <p className="native-agent-missing" role="status">This agent is no longer available.</p>
      )}
    </div>
  );
}
