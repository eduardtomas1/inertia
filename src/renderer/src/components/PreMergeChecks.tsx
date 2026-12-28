import { CircleAlert, CircleCheck, CircleDot, Clock, ExternalLink } from "lucide-react";
import type { ReactNode } from "react";

import type {
  GitHubRequiredCheck,
  GitHubRequiredChecks,
  GitPreMergeCheck,
  GitPreMergeConfidence,
  GitPreMergeEvidenceState,
} from "@shared/contracts";

type Check = GitPreMergeCheck | GitHubRequiredCheck;
type OpenLink = (url: string) => Promise<void>;

const checkLabels = {
  passed: "Passed", failed: "Failed", pending: "Pending", skipped: "Skipped",
  cancelled: "Cancelled", neutral: "Neutral", missing: "Missing", unknown: "Unknown",
  approval: "Needs approval",
};
const strictLabels = { ready: "Met", blocked: "Not met", pending: "Pending", unknown: "Unknown" };
const countOrder: GitPreMergeEvidenceState[] = [
  "passed", "skipped", "failed", "pending", "cancelled", "neutral", "missing", "unknown",
];

function stateSummary(checks: readonly Pick<GitPreMergeCheck, "state">[]): string {
  if (checks.length === 0) return "No checks reported";
  return countOrder.flatMap((state) => {
    const count = checks.filter((check) => check.state === state).length;
    return count || state === "passed" ? [`${count} ${state}`] : [];
  }).join(" · ");
}

function requiredLabel(required: GitHubRequiredChecks): string {
  if (required.state === "none") return "None required";
  if (required.state === "passed" && required.checks.some((check) => check.state !== "passed")) return "Satisfied";
  if (required.state === "pending" && required.checks.some((check) => check.state === "approval")) return "Needs approval";
  return checkLabels[required.state];
}

function StateMark({ state }: { state: Check["state"] }): React.JSX.Element {
  if (state === "passed") return <CircleCheck aria-hidden="true" />;
  if (state === "pending" || state === "approval") return <Clock aria-hidden="true" />;
  if (state === "failed" || state === "cancelled") return <CircleAlert aria-hidden="true" />;
  return <CircleDot aria-hidden="true" />;
}

function CheckName({ check, openLink }: { check: Check; openLink: OpenLink }): React.JSX.Element {
  const url = check.detailsUrl;
  return url ? (
    <button type="button" className="pre-merge-check-link" aria-label={`Open ${check.name} on GitHub`}
      onClick={() => void openLink(url)}>
      <span>{check.name}</span><ExternalLink size={12} aria-hidden="true" />
    </button>
  ) : <strong>{check.name}</strong>;
}

function CheckList({ checks, openLink }: { checks: Check[]; openLink: OpenLink }): React.JSX.Element {
  return (
    <ul className="pre-merge-status-list">
      {checks.map((check, index) => (
        <li data-state={check.state} key={`${check.name}:${index}`}>
          <StateMark state={check.state} />
          <span>
            <CheckName check={check} openLink={openLink} />
            {"workflow" in check && check.workflow && <small>{check.workflow}</small>}
            {"sourceAppId" in check && check.sourceAppId && <small>GitHub App #{check.sourceAppId}</small>}
          </span>
          <em>{checkLabels[check.state]}</em>
        </li>
      ))}
    </ul>
  );
}

function SummaryRow({ label, answer, detail, state, note }: {
  label: string;
  answer: string;
  detail?: ReactNode;
  state?: string;
  note?: string;
}): React.JSX.Element {
  return (
    <div>
      <dt>{label}</dt>
      <dd data-state={state}>
        <strong>{answer}</strong>
        {detail && <div className="pre-merge-summary-detail">{detail}</div>}
        {note && <p className="pre-merge-caution">{note}</p>}
      </dd>
    </div>
  );
}

export function ConfidenceSummary({ confidence, loading, openLink }: {
  confidence: GitPreMergeConfidence | null;
  loading: boolean;
  openLink: OpenLink;
}): React.JSX.Element {
  const fallback = loading ? "Checking…" : "Unknown";
  const required = confidence?.requiredChecks;
  const single = required?.checks.length === 1 ? required.checks[0] : null;
  const requiredAnswer = required ? requiredLabel(required) : fallback;
  const note = required?.state === "missing" && single?.sourceAppId
    ? `${required.detail} Expected GitHub App #${single.sourceAppId}.`
    : required?.state === "missing" || requiredAnswer === "Satisfied" ? required?.detail : undefined;
  const strict = confidence?.mergeReadiness;
  const local = confidence?.identity.state;
  const checkout = local === "exact" ? "Matches PR"
    : local === "mismatch" ? "Different commit"
      : local === "changed" ? "Changed during refresh" : fallback;
  const checks = confidence?.github ? confidence.checks : null;
  const reasons = strict?.blockers ?? [];
  return (
    <section className="pre-merge-section pre-merge-overview" aria-label="Confidence summary">
      <dl className="pre-merge-summary" aria-live="polite" aria-busy={loading}>
        <SummaryRow label="Required by GitHub" state={required?.state}
          answer={requiredAnswer} note={note}
          detail={single
            ? <CheckName check={single} openLink={openLink} />
            : required?.checks.length ? `${required.checks.length} required checks` : null} />
        <SummaryRow label="All checks"
          answer={checks ? stateSummary(checks) : fallback}
          detail={confidence?.checksTruncated ? "Partial results" : null} />
        <SummaryRow label="Local checkout" state={local} answer={checkout}
          detail={confidence ? (confidence.local.dirty ? "Uncommitted changes" : "Clean") : null} />
        <SummaryRow label="Inertia’s strict standard" state={strict?.state}
          answer={strict ? strictLabels[strict.state] : fallback}
          detail={strict && strict.state !== "unknown" && (reasons.length > 1 ? (
            <details className="pre-merge-reasons">
              <summary>{reasons.length} reasons</summary>
              <ul className="pre-merge-blockers">
                {reasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            </details>
          ) : reasons[0] ?? "All checks and three platforms passed")} />
        <SummaryRow label="Release" answer="Not proven" detail="Separate release evidence required" />
      </dl>
    </section>
  );
}

export function HostedChecks({ confidence, openLink }: {
  confidence: GitPreMergeConfidence;
  openLink: OpenLink;
}): React.JSX.Element {
  const required = confidence.requiredChecks.checks;
  const pendingOrFailed = confidence.checks.filter(({ state }) => state !== "passed" && state !== "skipped");
  const groups = [
    { label: "Skipped jobs", checks: confidence.checks.filter(({ state }) => state === "skipped") },
    { label: "Passed checks", checks: confidence.checks.filter(({ state }) => state === "passed") },
  ];
  return (
    <section className="pre-merge-section" aria-labelledby="pre-merge-checks-title">
      <div className="pre-merge-section-heading">
        <h3 id="pre-merge-checks-title">Hosted checks</h3>
        <span className="pre-merge-source">GitHub</span>
      </div>
      {required.length > 1 && (
        <div className="pre-merge-required">
          <h4>Required by GitHub</h4>
          <CheckList checks={required} openLink={openLink} />
        </div>
      )}
      <div className="pre-merge-platforms" role="group" aria-label="Platform coverage">
        {confidence.platforms.map((platform) => (
          <div data-state={platform.state} key={platform.platform}>
            <StateMark state={platform.state} />
            <strong>{platform.platform}</strong>
            <span>{platform.checks.length > 0 ? stateSummary(platform.checks) : "Missing"}</span>
          </div>
        ))}
      </div>
      {pendingOrFailed.length > 0 && <CheckList checks={pendingOrFailed} openLink={openLink} />}
      {groups.map(({ label, checks }) => checks.length > 0 && (
        <details key={label} className="pre-merge-details">
          <summary>{label} ({checks.length})</summary>
          <CheckList checks={checks} openLink={openLink} />
        </details>
      ))}
      {confidence.checksTruncated && <p className="pre-merge-caution">Only part of the check list could be verified.</p>}
      <p className="pre-merge-evidence-note">GitHub also applies other merge rules. Platform counts use job and workflow names.</p>
    </section>
  );
}
