import { Check, CircleAlert } from "lucide-react";
import { useId } from "react";

import type { ModelBackendProfileView } from "@shared/contracts";
import {
  combinedReviewFindings, expandReviewers, sameReviewPin, type ReviewFinding,
  type ReviewTeamInspection, type ReviewTeamMember, type ReviewTeamReport,
} from "@shared/review-teams";
import { reviewerRouteLabel } from "@shared/review-team-routes";
import { LoadingMark } from "../ui";

function location(finding: ReviewFinding): string {
  return finding.line === null ? finding.path : `${finding.path}:${finding.line}`;
}

export function verifiedReviewBackend(member: ReviewTeamMember, profiles: readonly ModelBackendProfileView[]) {
  return profiles.find((item) => item.id === member.route.backendProfileId
    && item.harnessId === member.route.harnessId && item.configurationRevision === member.backendRevision
    && (item.preset === "native" || item.updatedAt === member.backendUpdatedAt));
}

export function reviewRouteText(member: ReviewTeamMember, profiles: readonly ModelBackendProfileView[]) {
  const backend = verifiedReviewBackend(member, profiles)?.displayName ?? member.route.backendProfileId;
  const model = reviewerRouteLabel(member);
  return `${backend} · ${model}${member.route.reasoningEffort ? " effort" : " · Default effort"}`;
}

export function reviewFreshness(report: ReviewTeamReport, inspection?: ReviewTeamInspection) {
  if (!inspection) return "Checking the reviewed diff…";
  const { pin, head } = inspection;
  if (head && report.pin.head !== head) {
    return `Reviewed ${report.pin.head.slice(0, 8)} · now ${head.slice(0, 8)}. Review again before drafting fixes.`;
  }
  if (!pin) return inspection.reason ?? "Refresh to verify the reviewed diff.";
  if (sameReviewPin(pin, report.pin)) return null;
  return "The diff changed. Review again before drafting fixes.";
}

export function ReviewTeamResults({ report, profiles, running, selected, disabled, onSelect }: {
  report: ReviewTeamReport;
  profiles: readonly ModelBackendProfileView[];
  running: boolean;
  selected: number[];
  disabled: boolean;
  onSelect(indexes: number[]): void;
}) {
  const prefix = useId();
  const members = expandReviewers(report.team);
  const completed = report.reviewers.filter(({ status }) => status === "completed").length;
  const failed = report.reviewers.filter(({ status }) => status === "failed").length;
  const cancelled = report.reviewers.filter(({ status }) => status === "cancelled").length;
  const rejected = report.reviewers.reduce((count, item) =>
    count + (item.status === "completed" ? item.rejectedFindings ?? 0 : 0), 0);
  const total = report.reviewers.length;
  const findings = combinedReviewFindings(report);
  const reported = (index: number) => {
    const reviewer = report.reviewers[index];
    return reviewer?.status === "completed" && reviewer.modelReported;
  };
  const source = (index: number) => {
    const { name, member } = members[index]!;
    return `#${index + 1} ${name} · ${reported(index) ? "" : "Requested "}${reviewRouteText(member, profiles)}`;
  };
  const sources = (indexes: number[]) => {
    const groups = new Map<ReviewTeamMember, number[]>();
    for (const index of indexes) {
      const { member } = members[index]!;
      groups.set(member, [...(groups.get(member) ?? []), index]);
    }
    return [...groups].map(([member, ids]) => {
      const numbers = ids.map((index) => `#${index + 1}`).join(", ");
      return `${numbers} · ${member.role} · ${ids.every(reported) ? "" : "Requested "}${reviewRouteText(member, profiles)}`;
    }).join(" / ");
  };
  return (
    <>
      <div className="team-progress" role="status">
        <div className="team-line">
          <strong>{report.team.name}</strong>
          <span className={completed === total ? "team-muted" : undefined}>
            {running && <LoadingMark label="Reviewing" size={14} />}
            {completed} of {total} finished{failed > 0 && ` · ${failed} failed`}{cancelled > 0 && ` · ${cancelled} cancelled`}
          </span>
        </div>
        {running && <progress aria-label="Reviews settled" value={completed + failed + cancelled} max={total} />}
      </div>
      {report.reviewers.map((reviewer, index) => (reviewer.status === "failed" || reviewer.status === "cancelled") && (
        <div key={index} className="team-review-failure">
          <CircleAlert size={14} aria-hidden="true" />
          <span><strong>{source(index)}</strong> · {reviewer.message}</span>
        </div>
      ))}
      {rejected > 0 && <p className="team-stale" role="status">
        {rejected} {rejected === 1 ? "finding was" : "findings were"} skipped because the cited file or line could not be verified.
      </p>}
      {!running && findings.length === 0 && (
        <p className="team-muted">{completed === total && rejected === 0
          ? "All reviewers finished without reporting findings."
          : "No findings are available from the completed reports. This review is incomplete."}</p>
      )}
      {findings.length > 0 && (
        <div className="team-findings">
          <div className="team-line">
            <strong>{findings.length} {findings.length === 1 ? "finding" : "findings"}</strong>
            <span className="team-muted">{selected.length} selected</span>
          </div>
          {findings.map((item, index) => (
            <label key={JSON.stringify([item.path, item.line, item.title])} className="team-finding">
              <input type="checkbox" disabled={disabled || running} checked={selected.includes(index)}
                aria-labelledby={`${prefix}-title-${index}`}
                aria-describedby={`${prefix}-meta-${index} ${prefix}-detail-${index} ${prefix}-sources-${index}`}
                onChange={(event) => onSelect(event.target.checked ? [...selected, index] : selected.filter((id) => id !== index))} />
              <span>
                <span className="team-finding-meta" id={`${prefix}-meta-${index}`}>
                  <strong data-severity={item.severity}>{item.severity}</strong>
                  <code>{location(item)}</code>
                  <span>Found by {item.sources.length}</span>
                </span>
                <strong id={`${prefix}-title-${index}`}>{item.title}</strong>
                <span className="team-muted" id={`${prefix}-detail-${index}`}>{item.detail}</span>
                <span className="team-sources" id={`${prefix}-sources-${index}`}>{sources(item.sources)}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      <details className="team-originals" open={running || undefined}>
        <summary>Original reports ({total})</summary>
        {report.reviewers.map((reviewer, index) => (
          <details key={index}>
            <summary>
              {source(index)}{" "}
              <span className="team-muted">
                {reviewer.status === "completed" ? <><Check size={14} aria-hidden="true" /> {reviewer.reply.findings.length} found
                  {reviewer.rejectedFindings ? ` · ${reviewer.rejectedFindings} skipped` : ""}</> : reviewer.status}
              </span>
            </summary>
            {reviewer.status === "completed" ? (
              <>
                <p>{reviewer.reply.summary}</p>
                {reviewer.reply.findings.map((item, i) => <p key={i}>
                  <strong>{item.severity} · {location(item)} · {item.title}</strong><br />{item.detail}
                </p>)}
              </>
            ) : reviewer.status !== "running" ? <p>{reviewer.message}</p> : null}
          </details>
        ))}
      </details>
    </>
  );
}
