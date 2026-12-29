import { Plus, RefreshCw, Square } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { backendEndpointIdentity } from "@shared/backend-endpoint-identity";
import { API_KEY_BACKEND_PRESET_IDS, BACKEND_PRESETS, normalizeBackendBaseUrl } from "@shared/backend-presets";
import { NATIVE_ANTHROPIC_PROFILE_ID } from "@shared/claude-backend-profiles";
import { providerIdForHarness } from "@shared/model-routing";
import {
  MAX_REVIEW_TEAMS, reviewerCount, type ReviewPin, type ReviewSource, type ReviewTeam,
} from "@shared/review-teams";
import { useNativePreviewSuspension } from "../../hooks/useNativePreviewSuspension";
import { captureModalFocus } from "../../utils/modalFocus";
import { DialogShell } from "../DialogShell";
import { ProviderBrandIcon } from "../ProviderBrandIcon";
import { IconButton, LoadingMark } from "../ui";
import { memberProblem, ReviewTeamEditor } from "./ReviewTeamEditor";
import { reviewFreshness, reviewRouteText, ReviewTeamResults, verifiedReviewBackend } from "./ReviewTeamResults";
import { useReviewTeam, type ReviewTeamDialogProps } from "./useReviewTeam";
import "./ReviewTeamDialog.css";

function comparison(source: ReviewSource): string {
  if (source.kind === "changes") return "Working changes";
  if (source.kind === "commit") return "Latest commit";
  const name = source.base.replace(/^refs\/(heads|remotes)\//u, "");
  return `Branch since ${name}${source.base.startsWith("refs/heads/") ? " (local)" : ""}`;
}

function pinText(pin: ReviewPin): string {
  return `${pin.files} ${pin.files === 1 ? "file" : "files"} · commit ${pin.head.slice(0, 8)}`;
}

const officialEndpoints = API_KEY_BACKEND_PRESET_IDS.map((id) => {
  const { protocol, baseUrl } = BACKEND_PRESETS[id];
  return { protocol, identity: backendEndpointIdentity(normalizeBackendBaseUrl(protocol, baseUrl)) };
});

const dollars = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2,
});

function spendSummary(team: ReviewTeam, { profiles, claudeMaxBudgetUsd }: ReviewTeamDialogProps): string {
  const covered = team.members.reduce((count, member) => {
    const profile = verifiedReviewBackend(member, profiles);
    if (profile?.providerId !== "claude" || profile.harnessId !== "claude-agent-sdk") return count;
    const official = profile.source === "custom" && officialEndpoints.some((endpoint) =>
      endpoint.protocol === profile.protocol && endpoint.identity === profile.endpointIdentity);
    return count + (profile.id === NATIVE_ANTHROPIC_PROFILE_ID || official ? member.count : 0);
  }, 0);
  if (!claudeMaxBudgetUsd || !covered) return "No spend limit set.";
  const total = dollars.format(claudeMaxBudgetUsd * covered);
  const summary = `Up to ${dollars.format(claudeMaxBudgetUsd)} per Claude reviewer, ${total} total`;
  return covered === reviewerCount(team.members) ? `${summary}.`
    : `${summary} for ${covered} covered ${covered === 1 ? "reviewer" : "reviewers"}. Other reviewers have no spend limit.`;
}

export default function ReviewTeamDialog(props: ReviewTeamDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const reviewAgain = useRef<HTMLButtonElement>(null);
  const teamSelect = useRef<HTMLSelectElement>(null);
  const newTeam = useRef<HTMLButtonElement>(null);
  const control = useReviewTeam(props);
  const { state, selected, current, view, setView, activeRunId, busy, error, setError } = control;
  const [editing, setEditing] = useState<ReviewTeam>();
  const [checked, setChecked] = useState<{ runId: string; indexes: number[] }>();
  const report = state?.report && (!activeRunId || state.report.id === activeRunId) ? state.report : null;
  const choices = report && checked?.runId === report.id ? checked.indexes : [];
  const count = selected ? reviewerCount(selected.members) : 0;
  const unavailable = selected?.members.map((member) => memberProblem(member, props)) ?? [];
  const canStart = Boolean(selected && current?.pin && !activeRunId && !unavailable.some(Boolean));
  const stale = report && !activeRunId ? reviewFreshness(report, current) : null;
  const canDraft = !stale && choices.length > 0;
  const plan = () => { if (!busy) { setError(undefined); setView("plan"); } };
  const editor = (team?: ReviewTeam) => { if (!busy) { setError(undefined); setEditing(team); setView("editor"); } };
  const setup = () => { if (!busy) { props.onClose(); props.onSetup(); } };
  const review = () => { if (!busy && canStart) { setChecked(undefined); void control.start(); } };
  useNativePreviewSuspension(true);
  useLayoutEffect(() => captureModalFocus(), []);
  const planReady = view === "plan" && Boolean(state);
  useLayoutEffect(() => {
    if (view === "editor") return;
    const first = planReady ? teamSelect.current ?? newTeam.current : reviewAgain.current;
    (first && !first.disabled ? first : closeRef.current)?.focus();
  }, [planReady, view, activeRunId]);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const recover = () => {
      const focused = document.activeElement;
      if (dialog.isConnected && (focused === document.body || (dialog.contains(focused) && focused?.matches(":disabled")))) {
        closeRef.current?.focus({ preventScroll: true });
      }
    };
    const afterBlur = (event: FocusEvent) => {
      if (!event.relatedTarget) queueMicrotask(recover);
    };
    const observer = new MutationObserver(recover);
    observer.observe(dialog, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] });
    dialog.addEventListener("focusout", afterBlur);
    return () => { observer.disconnect(); dialog.removeEventListener("focusout", afterBlur); };
  }, []);

  const footer = view === "editor" ? null : activeRunId ? (
    <>
      <button key="stop" type="button" className="secondary-button" aria-disabled={busy || undefined}
        onClick={() => { if (!busy) void control.stop(); }}>
        <Square size={14} aria-hidden="true" />{busy ? "Stopping…" : "Stop reviews"}
      </button>
      <button key="hide" type="button" className="primary-button" onClick={props.onClose}>Hide</button>
    </>
  ) : view === "report" && report ? (
    <>
      <button key="plan" ref={reviewAgain} type="button" className="secondary-button" aria-disabled={busy || undefined}
        onClick={plan}>Review again</button>
      <button key="draft" type="button" className="primary-button" disabled={!canDraft} aria-disabled={busy || undefined}
        onClick={() => { if (!busy && canDraft) void control.draftFixes(report.id, choices); }}>Draft fixes for this chat</button>
    </>
  ) : (
    <>
      <button key="close" type="button" className="secondary-button" onClick={props.onClose}>Close</button>
      {selected && <button key="start" type="button" className="primary-button" disabled={!canStart} aria-disabled={busy || undefined} onClick={review}>
        Start {count} {count === 1 ? "review" : "reviews"}
      </button>}
    </>
  );

  return createPortal(
    <DialogShell
      ref={dialogRef}
      tabIndex={-1}
      className="review-team-dialog"
      bodyClassName="team-body"
      titleId={titleId}
      title={view === "editor" ? editing ? "Edit review team" : "New review team" : "Review with team"}
      description={view === "editor" ? "Save reviewer roles for any chat in this project."
        : view === "report" && report ? `${comparison(report.pin.source)} · ${pinText(report.pin)}`
          : "Independent, read-only reviews of one verified diff."}
      closeLabel="Close review teams" closeRef={closeRef} onClose={props.onClose}
      onDismiss={view !== "editor" ? props.onClose : undefined}
      headerActions={!activeRunId && view !== "editor" && (
        <IconButton label="Refresh teams and diff" aria-disabled={busy || undefined} onClick={() => { if (!busy) void control.reload(); }}>
          <RefreshCw size={14} aria-hidden="true" />
        </IconButton>
      )}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (view === "editor") plan();
        else props.onClose();
      }}
      footer={footer}
      footerStart={view === "plan" && state?.history.length ? (
        <button type="button" className="text-button" aria-disabled={busy || undefined}
          onClick={() => { if (!busy) void control.history(); }}>Last review</button>
      ) : activeRunId ? "Reviews continue while hidden." : undefined}
    >
      {error && <p className="dialog-error" role="alert">{error}</p>}
      {!state && !error && <LoadingMark label="Loading review teams" />}
      {state && view === "editor" && (
        <ReviewTeamEditor team={editing} context={{ ...props, onSetup: setup }} busy={busy} onBack={plan}
          onSave={(draft) => void control.save(draft, editing)} onDelete={() => { if (editing) void control.remove(editing); }} />
      )}
      {state && view === "plan" && (
        <>
          {state.teams.length ? (
            <div className="team-picker">
              <label className="dialog-field">Team
                <select ref={teamSelect} value={selected?.id ?? ""} disabled={busy} onChange={(event) => {
                  control.setSelectedId(event.target.value); setError(undefined);
                }}>
                  {!selected && <option value="" disabled>Choose a saved team</option>}
                  {state.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                </select>
              </label>
              <button type="button" className="secondary-button" disabled={!selected} aria-disabled={busy || undefined} onClick={() => editor(selected)}>Edit</button>
              <button type="button" className="secondary-button" disabled={state.teams.length >= MAX_REVIEW_TEAMS} aria-disabled={busy || undefined}
                onClick={() => editor()}><Plus size={14} /> New team</button>
            </div>
          ) : (
            <div className="team-line">
              <span className="team-muted">Save a team of up to six reviewers for this project.</span>
              <button ref={newTeam} type="button" className="primary-button" aria-disabled={busy || undefined} onClick={() => editor()}><Plus size={14} /> New team</button>
            </div>
          )}
          <label className="dialog-field">What to review
            <select disabled={busy}
              value={control.source.kind === "branch" ? control.source.base : control.source.kind}
              onChange={(event) => {
                const value = event.target.value;
                setError(undefined);
                control.setSource(value === "changes" || value === "commit" ? { kind: value } : { kind: "branch", base: value });
              }}>
              <option value="changes">Working changes · including untracked files</option>
              <option value="commit">Latest commit · compared with its first parent</option>
              {control.source.kind === "branch" && !current?.branches.includes(control.source.base)
                && <option value={control.source.base} disabled>{comparison(control.source)}</option>}
              {current?.branches.map((base) => <option key={base} value={base}>{comparison({ kind: "branch", base })}</option>)}
            </select>
          </label>
          {selected && (
            <section aria-label="Reviewers" className="team-roster">
              {selected.members.map((member, index) => (
                <div key={index}>
                  <div className="team-roster-row">
                    <ProviderBrandIcon providerId={providerIdForHarness(member.route.harnessId)} size={16} decorative />
                    <strong title={member.route.modelId}>
                      {member.count} × {reviewRouteText(member, props.profiles)}
                    </strong>
                    <span className="team-muted">{member.role}</span>
                  </div>
                  {unavailable[index] && <p className="dialog-error">{unavailable[index]}</p>}
                </div>
              ))}
              {unavailable.some(Boolean) && <button type="button" className="text-button" aria-disabled={busy || undefined} onClick={setup}>Agent settings</button>}
            </section>
          )}
          {!current ? <span className="team-muted" role="status">Verifying the diff…</span>
            : current.pin ? <div className="team-muted" role="status">
              {count > 0 && `${count} ${count === 1 ? "reviewer" : "reviewers"} · `}{pinText(current.pin)}
              <br />Each reviewer receives the diff in one request, limited to 3 minutes.
              <br />Provider usage applies. {selected && spendSummary(selected, props)}
            </div> : <p className="dialog-error" role="alert">{current.reason}</p>}
          {current?.pin && current.paths && (
            <details className="team-originals">
              <summary>Files shared with reviewers</summary>
              {current.paths.map((path, index) => <p key={index}><code>{path}</code></p>)}
            </details>
          )}
        </>
      )}
      {view === "report" && (report ? (
        <>
          {state && state.history.length > 1 && !activeRunId && (
            <label className="dialog-field">Review history
              <select value={report.id} disabled={busy}
                onChange={(event) => { setChecked(undefined); void control.history(event.target.value); }}>
                {state.history.map((item) => <option key={item.id} value={item.id}>
                  {item.teamName} · {item.head.slice(0, 8)} · {new Date(item.startedAt).toLocaleString()}
                </option>)}
              </select>
            </label>
          )}
          {stale && <div role="status" className={current ? "team-stale" : "team-muted"}>{stale}</div>}
          {!activeRunId && report.reviewers.some((item) => item.status !== "completed" || item.rejectedFindings) && (
            <span className="team-muted">Review again opens the plan for the whole team.</span>
          )}
          <ReviewTeamResults report={report} profiles={props.profiles} running={Boolean(activeRunId)} selected={choices}
            disabled={Boolean(stale || busy)} onSelect={(indexes) => setChecked({ runId: report.id, indexes })} />
        </>
      ) : <div className="team-muted" role="status"><LoadingMark label="Checking the review plan" /> Checking all routes and the diff…</div>)}
    </DialogShell>,
    document.body,
  );
}
