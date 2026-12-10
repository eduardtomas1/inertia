import { Bug, Check, ChevronDown, CircleAlert, Copy, Info, TriangleAlert } from "lucide-react";
import { INTERFACE_LOCALE } from "../lib/locale";
import {
  diagnosticDefinition,
  type DiagnosticEventEntry,
  type DiagnosticRecord,
  type DiagnosticSeverity,
  type DiagnosticSubsystem,
} from "@shared/application-diagnostics";
import { navigateDiagnosticContext } from "../utils/diagnosticNavigation";
import { HintButton } from "./HintButton";

export type DiagnosticsListEntry =
  | { kind: "incident"; id: string; at: string; record: DiagnosticRecord }
  | { kind: "event"; id: string; at: string; entry: DiagnosticEventEntry };

export const SOURCE_NAMES: Readonly<Record<DiagnosticSubsystem, string>> = {
  application: "Application", runtime: "Runtime", provider: "Providers", git: "Git", terminal: "Terminal", discord: "Discord",
};
const LEVEL_NAMES: Readonly<Record<DiagnosticSeverity, string>> = { info: "Info", warning: "Warning", error: "Error" };
const OUTCOME_NAMES: Readonly<Record<DiagnosticRecord["outcome"], string>> = {
  "not-started": "Not started", failed: "Failed", unknown: "Outcome unknown",
  observing: "Observing", recovered: "Recovered", ended: "Observation ended",
};

export function formatDiagnosticTime(at: string): string {
  return new Date(at).toLocaleString(INTERFACE_LOCALE, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
  });
}

function LevelIcon({ severity, recovered }: { severity: DiagnosticSeverity; recovered: boolean }): React.JSX.Element {
  if (recovered) return <Check size={14} aria-hidden="true" />;
  if (severity === "error") return <CircleAlert size={14} aria-hidden="true" />;
  if (severity === "warning") return <TriangleAlert size={14} aria-hidden="true" />;
  return <Info size={14} aria-hidden="true" />;
}

interface RowProps {
  item: DiagnosticsListEntry;
  expanded: boolean;
  onToggle(): void;
  runtimeReady: boolean;
  currentIncident: boolean;
  copying: boolean;
  onCopy(record: DiagnosticRecord): void;
  /** Present only where the issue reporter is available on the same page. */
  onReport?: (record: DiagnosticRecord) => void;
  providerLabel(id: string): string;
  projectLabel(id: string): string;
  conversationTitle(id: string): string | undefined;
}

export function DiagnosticsEventRow(props: RowProps): React.JSX.Element {
  const { item, expanded } = props;
  const severity = item.kind === "incident" ? item.record.severity : item.entry.severity;
  const subsystem = item.kind === "incident" ? item.record.subsystem : item.entry.subsystem;
  const title = item.kind === "incident" ? diagnosticDefinition(item.record.code).title : item.entry.title;
  const recovered = item.kind === "incident" && item.record.outcome === "recovered";
  const context = item.kind === "incident" ? item.record.context : null;
  const meta = [
    SOURCE_NAMES[subsystem],
    context?.providerId ? props.providerLabel(context.providerId) : null,
    context?.projectId ? props.projectLabel(context.projectId) : null,
    LEVEL_NAMES[severity],
  ].filter(Boolean).join(" · ");
  const detailId = `diagnostics-detail-${item.id}`;
  return <li className={`diagnostics-event severity-${severity}${recovered ? " is-recovered" : ""}`}>
    <button type="button" className="diagnostics-event-row" aria-expanded={expanded} aria-controls={expanded ? detailId : undefined} onClick={props.onToggle}>
      <span className="diagnostics-event-icon"><LevelIcon severity={severity} recovered={recovered} /></span>
      <span className="diagnostics-event-copy"><strong>{title}</strong><span>{meta}</span></span>
      <time dateTime={item.at}>{formatDiagnosticTime(item.at)}</time>
      <ChevronDown className="diagnostics-event-chevron" size={14} aria-hidden="true" />
    </button>
    {expanded && <div className="diagnostics-event-detail" id={detailId}>
      {item.kind === "incident" ? <IncidentDetail {...props} record={item.record} /> : <EventDetail entry={item.entry} />}
    </div>}
  </li>;
}

function EventDetail({ entry }: { entry: DiagnosticEventEntry }): React.JSX.Element {
  return <dl className="diagnostics-facts">
    <div><dt>Event</dt><dd><code>{entry.event}</code></dd></div>
    {entry.detail.length > 0 && <div className="is-wide"><dt>Details</dt><dd><code className="diagnostics-detail-code" role="region" aria-label="Event details" tabIndex={0}>{entry.detail.join("\n")}</code></dd></div>}
  </dl>;
}

function IncidentDetail(props: RowProps & { record: DiagnosticRecord }): React.JSX.Element {
  const { record } = props;
  const definition = diagnosticDefinition(record.code);
  const conversation = record.context.conversationId ? props.conversationTitle(record.context.conversationId) : undefined;
  const openReason = !conversation
    ? "Conversation is unavailable or deleted"
    : !props.runtimeReady ? "Reconnect the runtime to open this conversation" : undefined;
  const outcome = props.currentIncident && record.outcome === "failed" && record.operation === "provider-connect" && !record.context.turnId
    ? "Needs attention"
    : record.outcome === "observing" && !props.currentIncident ? "Historical observation" : OUTCOME_NAMES[record.outcome];
  const inactivity = record.code === "turn.inactivity" && record.metadata.silenceMs !== undefined
    ? ` Observed silence: ${Math.round(record.metadata.silenceMs / 1_000)} seconds.`
    : "";
  return <>
    <p>{definition.cause}{inactivity}</p>
    <p>{record.outcome === "recovered"
      ? "This condition recovered. Earlier failed or uncertain operations remain separate; nothing was replayed automatically."
      : definition.nextStep}</p>
    <dl className="diagnostics-facts">
      <div><dt>Outcome</dt><dd>{outcome}</dd></div>
      <div><dt>Occurrences</dt><dd>{record.occurrences}</dd></div>
      <div><dt>Code</dt><dd><code>{record.code}</code></dd></div>
      <div><dt>Correlation</dt><dd><code>{record.correlationId}</code></dd></div>
      <div><dt>First seen</dt><dd>{formatDiagnosticTime(record.firstAt)}</dd></div>
      <div><dt>Last seen</dt><dd>{formatDiagnosticTime(record.at)}</dd></div>
      {record.metadata.httpStatus !== undefined && <div><dt>HTTP status</dt><dd>{record.metadata.httpStatus}</dd></div>}
      {record.metadata.exitCode !== undefined && <div><dt>Exit code</dt><dd>{record.metadata.exitCode}</dd></div>}
      {record.context.conversationId && <div><dt>Conversation</dt><dd>{conversation ?? "Unavailable or deleted conversation"}</dd></div>}
    </dl>
    <div className="diagnostics-event-actions">
      {definition.action === "providers" || definition.action === "discord" ? <button type="button" className="secondary-button"
        onClick={() => navigateDiagnosticContext({ section: definition.action as "providers" | "discord" })}>
        Open {definition.action === "providers" ? "provider" : "Discord"} settings
      </button> : null}
      {record.context.conversationId && (
        <HintButton className="secondary-button" aria-disabled={openReason ? "true" : undefined} hint={openReason}
          onClick={() => { if (!openReason) navigateDiagnosticContext({ conversationId: record.context.conversationId! }); }}>
          Open affected conversation
        </HintButton>
      )}
      <button type="button" className="secondary-button" aria-disabled={props.copying} onClick={() => { if (!props.copying) props.onCopy(record); }}>
        <Copy size={14} aria-hidden="true" />Copy incident
      </button>
      {props.onReport && <button type="button" className="secondary-button" onClick={() => props.onReport!(record)}>
        <Bug size={14} aria-hidden="true" />Report this incident
      </button>}
    </div>
  </>;
}
