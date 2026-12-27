import { Fragment, memo, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, CircleDot, Code2, FileText, Search, Terminal, TriangleAlert, Wrench } from "lucide-react";
import "./ActivityGroup.css";
import clsx from "clsx";
import type { AgentActivity } from "@shared/contracts";
import {
  activityAttentionSeverity,
  activityCommandLine,
  activityDetailPresentation,
  activityExecutionCategory,
  activityNeedsAttention,
  activitySummarySentence,
  activitySummarySentenceLabel,
  activityWorkKind,
  hostToolActivityTitle,
  isInterruptedActivity,
  resolveActivityGroupWindow,
  summarizeActivities,
  turnStatusLabel,
  type ActivityAttentionSeverity,
  type ActivityWorkKind,
  type TurnExecutionStreamEntry,
} from "../../utils/responseTimeline";
import { Tooltip, useTooltip } from "../Tooltip";
import { LoadingMark } from "../ui";
import { WorkingOrb } from "../working-indicator/WorkingOrb";
import { useWorkingIndicator } from "../working-indicator/WorkingIndicatorContext";
import { orbMotionForActivity, resolveOrbMotion, usesActivityOrbs } from "../working-indicator/orbMotion";
import { isProviderStopNotice } from "@shared/activity-display";
import { SubagentActivityRow } from "./SubagentActivityRow";
import { useLinkedActivityStatuses, useLinkedSubagent } from "./subagentActivityContext";
import { ActivityOutput } from "./ActivityOutput";
import { useAnchoredDetailsToggle } from "./useAnchoredDetailsToggle";

type ActivityLineSeverity = "neutral" | ActivityAttentionSeverity;

export function activityTitleConveysSeverity(
  title: string,
  severity: ActivityAttentionSeverity,
): boolean {
  return severity === "failure"
    ? /\b(?:error|failed|failure)\b/iu.test(title)
    : /\b(?:blocked|canceled|cancelled|incomplete|interrupted|partial(?:ly)?|skipped|unsupported|warned|warning)\b/iu
      .test(title);
}

function splitActivityTitle(
  title: string,
  severity: ActivityLineSeverity,
): {
  leadingTarget: string;
  verb: string;
  trailingTarget: string;
} {
  const trimmed = title.trim();
  const words = trimmed.split(/\s+/u).filter(Boolean);
  let statusVerbIndex = -1;
  if (severity !== "neutral") {
    words.forEach((word, index) => {
      if (
        /^(?:blocked|canceled|cancelled|error|failed|failure|incomplete|interrupted|partial|partially|skipped|unsupported|warned|warning)$/iu.test(
          word.replace(/[.:,;!?]+$/u, ""),
        )
      ) {
        statusVerbIndex = index;
      }
    });
  }
  const verbIndex = statusVerbIndex >= 0 ? statusVerbIndex : 0;
  return {
    leadingTarget: words.slice(0, verbIndex).join(" "),
    verb: words[verbIndex] ?? "",
    trailingTarget: words.slice(verbIndex + 1).join(" "),
  };
}

const WORK_KIND_ICONS: Record<ActivityWorkKind, typeof Terminal> = {
  command: Terminal,
  read: FileText,
  search: Search,
  edit: Code2,
  tool: Wrench,
  event: CircleDot,
};

export const ActivityRow = memo(function ActivityRow({
  activity,
  visibility,
  onBeforeToggle,
  onAfterToggle,
}: {
  activity: AgentActivity;
  visibility?: "recent" | "details" | "important";
  onBeforeToggle?: () => void;
  onAfterToggle?: () => void;
}): React.JSX.Element {
  const [detailExpanded, setDetailExpanded] = useState(false);
  const outputId = useId();
  const rowRef = useRef<HTMLDivElement>(null);
  const tooltip = useTooltip(rowRef, {});
  const anchorToggleHandlers = useAnchoredDetailsToggle(onBeforeToggle, onAfterToggle);
  const interrupted = isInterruptedActivity(activity);
  const attentionSeverity = activityAttentionSeverity(activity);
  const needsAttention = attentionSeverity !== null;
  const severity: ActivityLineSeverity = attentionSeverity ?? "neutral";
  const detailPresentation = activityDetailPresentation(activity);
  const executionCategory = activityExecutionCategory(activity);
  const workKind = activityWorkKind(activity);
  const commandLine = activityCommandLine(activity);
  const showDisclosure = Boolean(
    detailPresentation.full
    && (detailPresentation.expandable || needsAttention),
  );
  const showInlineDetail = Boolean(
    detailPresentation.full && !showDisclosure && !needsAttention,
  );
  const Icon = severity !== "neutral" ? TriangleAlert : WORK_KIND_ICONS[workKind];
  const indicator = useWorkingIndicator();
  const runningOrb = activity.status === "running"
    && severity === "neutral"
    && usesActivityOrbs(indicator)
    ? resolveOrbMotion(indicator, orbMotionForActivity(activity, executionCategory))
    : null;
  const readableTitle = hostToolActivityTitle(activity) ?? activity.title;
  const { leadingTarget, verb, trailingTarget } = commandLine
    ? { leadingTarget: "", verb: commandLine.verb, trailingTarget: commandLine.target }
    : splitActivityTitle(readableTitle, severity);
  const visibleTitle = commandLine
    ? `${commandLine.verb} ${commandLine.target}`
    : readableTitle;
  const spokenState = interrupted
    ? "Interrupted"
    : severity === "failure"
      ? "Failed"
      : severity === "warning"
        ? "Warning"
        : turnStatusLabel(activity.status);
  const visibleState = attentionSeverity
    && !activityTitleConveysSeverity(visibleTitle, attentionSeverity)
    ? spokenState
    : null;
  const disclosureLabel = activity.kind === "error" || interrupted || isProviderStopNotice(activity)
    ? "Details"
    : "Output";
  return (
    <div
      className={clsx(
        "agent-activity",
        `is-${activity.status}`,
        needsAttention && "is-important",
        showDisclosure && "has-technical-detail",
        detailExpanded && "is-detail-open",
      )}
      data-activity-kind={activity.kind}
      data-activity-category={executionCategory}
      data-activity-work={workKind}
      data-activity-severity={severity}
      data-activity-visibility={visibility}
      ref={rowRef}
      onPointerEnter={tooltip.handlers.onPointerEnter}
      onPointerLeave={tooltip.handlers.onPointerLeave}
      onPointerDown={tooltip.handlers.onPointerDown}
    >
      <span
        className="agent-activity-icon"
        aria-hidden="true"
        data-activity-indicator={runningOrb ? "orb" : undefined}
      >
        {runningOrb
          ? <WorkingOrb size={14} design={runningOrb.design} pace={runningOrb.pace} />
          : <Icon size={14} />}
      </span>
      <span className={clsx(
        "agent-activity-copy",
        showInlineDetail && "has-detail",
      )}>
        <span className="visually-hidden">{spokenState}: </span>
        <strong className="agent-activity-title">
          {leadingTarget && (
            <span className="agent-activity-target">{`${leadingTarget} `}</span>
          )}
          <span className="agent-activity-verb">{verb}</span>
          {trailingTarget && (
            <span className={clsx(
              "agent-activity-target",
              commandLine && "is-command",
            )}>
              {` ${trailingTarget}`}
            </span>
          )}
        </strong>
        {showInlineDetail && (
          <small className="agent-activity-detail">
            <span className="visually-hidden"> — </span>
            {detailPresentation.full}
          </small>
        )}
      </span>
      {visibleState && (
        <span className="agent-activity-state" aria-hidden="true">{visibleState}</span>
      )}
      {showDisclosure && (
        <button
          type="button"
          className="agent-activity-disclosure"
          aria-expanded={detailExpanded}
          aria-controls={detailExpanded ? outputId : undefined}
          aria-label={`${disclosureLabel}: ${visibleTitle}`}
          {...anchorToggleHandlers}
          onClick={() => {
            setDetailExpanded((current) => !current);
            anchorToggleHandlers.onClick();
          }}
        >
          <span>{disclosureLabel}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      )}
      {showDisclosure && detailExpanded && (
        <ActivityOutput id={outputId} activity={activity} full={detailPresentation.full} />
      )}
      {tooltip.layer && <Tooltip anchor={rowRef} layer={tooltip.layer} label={visibleTitle} />}
    </div>
  );
});

/** A tool row, or the delegated task it started when the provider linked one. */
function TimelineActivityRow(props: React.ComponentProps<typeof ActivityRow>): React.JSX.Element | null {
  const trace = useLinkedSubagent(props.activity.id);
  if (trace?.customAgentId) return null;
  return trace
    ? <SubagentActivityRow trace={trace} activity={props.activity} onBeforeToggle={props.onBeforeToggle} onAfterToggle={props.onAfterToggle} />
    : <ActivityRow {...props} />;
}

export const ActivityGroup = memo(function ActivityGroup({
  entry,
  settled = false,
  revealLatestFailure = false,
  onBeforeToggle,
  onAfterToggle,
}: {
  entry: Extract<TurnExecutionStreamEntry, { kind: "activity-group" }>;
  settled?: boolean;
  revealLatestFailure?: boolean;
  onBeforeToggle?: () => void;
  onAfterToggle?: () => void;
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const [expandRunning, setExpandRunning] = useState(false);
  const rowsId = useId();
  const activities = useLinkedActivityStatuses(entry.activities);
  const summary = useMemo(() => summarizeActivities(activities), [activities]);
  const containsAttention = summary.failed + summary.warnings > 0;
  const folded = settled && summary.running === 0;
  const indicator = useWorkingIndicator();
  const latestRunning = summary.running > 0 && usesActivityOrbs(indicator)
    ? [...activities].reverse().find((activity) => activity.status === "running")
    : undefined;
  const groupOrb = latestRunning
    ? resolveOrbMotion(
        indicator,
        orbMotionForActivity(latestRunning, activityExecutionCategory(latestRunning)),
      )
    : null;
  const mode = containsAttention ? "attention" : "calls";
  if (activities.length === 1) {
    const [activity] = activities;
    return (
      <div
        className="turn-activity-group"
        data-activity-group={entry.id}
        data-activity-group-mode={mode}
        data-activity-group-state="single"
      >
        <TimelineActivityRow
          activity={activity!}
          visibility={activityNeedsAttention(activity!) ? "important" : "recent"}
          onBeforeToggle={onBeforeToggle}
          onAfterToggle={onAfterToggle}
        />
      </div>
    );
  }
  const sentence = activitySummarySentence(summary);
  const rows = resolveActivityGroupWindow(activities, {
    expanded,
    settled: folded,
    revealLatestFailure,
    expandRunning,
  });
  const hiddenRunning = summary.running - rows.filter(({ activity, folded: hidden }) => !hidden && activity.status === "running").length;
  const toggle = (): void => {
    onBeforeToggle?.();
    setExpanded((current) => !current);
    window.requestAnimationFrame(() => onAfterToggle?.());
  };
  const MarkIcon = !folded ? CircleDot : summary.failed > 0 ? TriangleAlert : Check;
  return (
    <div
      className="turn-activity-group"
      data-activity-group={entry.id}
      data-activity-group-expanded={expanded}
      data-activity-group-mode={mode}
      data-activity-group-state={expanded ? "expanded" : folded ? "folded" : "live"}
    >
      <button
        type="button"
        className="turn-activity-group-summary"
        aria-expanded={expanded}
        aria-controls={rowsId}
        aria-label={activitySummarySentenceLabel(summary)}
        onClick={toggle}
      >
        <span
          className="turn-activity-group-mark"
          data-running={summary.running > 0}
          data-tone={folded && summary.failed > 0 ? "failure" : undefined}
          data-group-indicator={groupOrb ? "orb" : undefined}
          aria-hidden="true"
        >
          {groupOrb
            ? <WorkingOrb size={14} design={groupOrb.design} pace={groupOrb.pace} />
            : summary.running > 0
              ? <LoadingMark size={14} aria-hidden="true" />
              : <MarkIcon size={14} />}
        </span>
        <span className="turn-activity-group-parts">
          {sentence.length > 0 && (
            <span className="turn-activity-group-part turn-activity-group-sentence" data-tone="neutral">
              {sentence.map((phrase) => (
                <Fragment key={phrase.key}>
                  {`${phrase.joiner}${phrase.lead ? `${phrase.lead} ` : ""}`}
                  <span className="turn-activity-group-count" key={phrase.count}>
                    {phrase.count}
                  </span>
                  {` ${phrase.noun}`}
                </Fragment>
              ))}
            </span>
          )}
          {summary.failed > 0 && (
            <span className="turn-activity-group-part" data-tone="failure">
              <span className="turn-activity-group-count" key={summary.failed}>{summary.failed}</span>
              {" failed"}
            </span>
          )}
          {summary.warnings > 0 && (
            <span className="turn-activity-group-part" data-tone="warning">
              <span className="turn-activity-group-count" key={summary.warnings}>{summary.warnings}</span>
              {summary.warnings === 1 ? " warning" : " warnings"}
            </span>
          )}
        </span>
        <ChevronDown
          size={14}
          className="turn-activity-group-chevron"
          aria-hidden="true"
        />
      </button>
      {!expanded && (hiddenRunning > 0 || (expandRunning && summary.running > 0)) && (
        <button
          type="button"
          className="turn-activity-group-summary"
          aria-expanded={expandRunning}
          aria-controls={rowsId}
          onClick={() => {
            onBeforeToggle?.();
            setExpandRunning((current) => !current);
            window.requestAnimationFrame(() => onAfterToggle?.());
          }}
        >
          {expandRunning ? "Show fewer running operations" : `Show ${hiddenRunning} more running ${hiddenRunning === 1 ? "operation" : "operations"}`}
        </button>
      )}
      <div className="turn-activity-group-rows" id={rowsId}>
        {rows.map(({ activity, folded: rowFolded }) => (
          <div
            className="turn-activity-group-row"
            data-folded={rowFolded}
            aria-hidden={rowFolded || undefined}
            inert={rowFolded || undefined}
            key={activity.id}
          >
            <div>
              <TimelineActivityRow
                activity={activity}
                visibility={activityNeedsAttention(activity) ? "important" : "recent"}
                onBeforeToggle={onBeforeToggle}
                onAfterToggle={onAfterToggle}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
});
