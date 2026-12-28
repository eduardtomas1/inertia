import { ChevronDown, ChevronRight, Plus, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, type Ref } from "react";

import {
  CAPTURE_KINDS, MAX_EVIDENCE_ITEMS, MAX_EVIDENCE_URL_LENGTH, MAX_PULL_REQUEST_BODY_BYTES,
  type PullRequestEvidence, type PullRequestLink, type PullRequestMeasurement,
} from "@shared/pull-request-draft";
import type { PullRequestDraftState } from "./usePullRequestDraft";
import { IconButton, LoadingMark } from "./ui";
import "./PullRequestDescription.css";

function EvidenceFields({ evidence, disabled, locked, addingBlocked, update }: {
  evidence: PullRequestEvidence;
  disabled: boolean;
  locked: boolean;
  addingBlocked: boolean;
  update: PullRequestDraftState["updateEvidence"];
}): React.JSX.Element {
  const { links, measurements } = evidence;
  const focus = useRef<"link" | "measurement" | "addLink" | "addMeasurement" | null>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const addLink = useRef<HTMLButtonElement>(null);
  const addMeasurement = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (focus.current === "link") linkInput.current?.focus();
    if (focus.current === "measurement") nameInput.current?.focus();
    if (focus.current === "addLink") addLink.current?.focus();
    if (focus.current === "addMeasurement") addMeasurement.current?.focus();
    focus.current = null;
  }, [links.length, measurements.length]);
  const changeLink = (index: number, patch: Partial<PullRequestLink>): void =>
    update((current) => ({ ...current, links: current.links.map((item, i) => i === index ? { ...item, ...patch } : item) }));
  const changeMeasurement = (index: number, patch: Partial<PullRequestMeasurement>): void =>
    update((current) => ({ ...current, measurements: current.measurements.map((item, i) => i === index ? { ...item, ...patch } : item) }));
  return <>
    {links.map(({ kind, revision, url }, index) => (
      <div key={index} role="group" aria-label={`Capture ${index + 1}`} className="dialog-field pr-capture-row">
        <select aria-label="Capture type" value={kind} disabled={disabled || locked}
          onChange={(event) => changeLink(index, { kind: event.target.value as PullRequestLink["kind"] })}>
          {CAPTURE_KINDS.map((item) => <option key={item}>{item}</option>)}
        </select>
        <select aria-label="Revision" value={revision} disabled={disabled || locked}
          onChange={(event) => changeLink(index, { revision: event.target.value as PullRequestLink["revision"] })}>
          <option>Before</option>
          <option>After</option>
        </select>
        <input ref={index === links.length - 1 ? linkInput : undefined} aria-label="Capture link" type="url"
          placeholder="Permanent HTTPS link" value={url} autoComplete="off" spellCheck={false}
          maxLength={MAX_EVIDENCE_URL_LENGTH} disabled={disabled} readOnly={locked}
          onChange={(event) => changeLink(index, { url: event.target.value })} />
        <IconButton label={`Remove capture ${index + 1}`} disabled={disabled || locked} onClick={() => {
          focus.current = "addLink";
          update((current) => ({ ...current, links: current.links.filter((_, i) => i !== index) }));
        }}><X size={14} /></IconButton>
      </div>
    ))}
    {measurements.map((measurement, index) => (
      <div key={index} role="group" aria-label={`Measurement ${index + 1}`} className="dialog-field pr-measure-row">
        <label>
          <span>Measurement</span>
          <input ref={index === measurements.length - 1 ? nameInput : undefined}
            aria-label="Measurement name" value={measurement.name} maxLength={80} disabled={disabled} readOnly={locked}
            onChange={(event) => changeMeasurement(index, { name: event.target.value })} />
        </label>
        {(["before", "after"] as const).map((field) => (
          <label key={field}>
            <span>{field === "before" ? "Before" : "After"}</span>
            <input inputMode="decimal" value={measurement[field]} maxLength={32} disabled={disabled} readOnly={locked}
              onChange={(event) => changeMeasurement(index, { [field]: event.target.value })} />
          </label>
        ))}
        <label>
          <span>Unit</span>
          <input value={measurement.unit} maxLength={24} disabled={disabled} readOnly={locked}
            onChange={(event) => changeMeasurement(index, { unit: event.target.value })} />
        </label>
        <IconButton label={`Remove measurement ${index + 1}`} disabled={disabled || locked} onClick={() => {
          focus.current = "addMeasurement";
          update((current) => ({ ...current, measurements: current.measurements.filter((_, i) => i !== index) }));
        }}><X size={14} /></IconButton>
      </div>
    ))}
    {!evidence.reviewedSource && <div className="pr-draft-actions">
      <button ref={addLink} type="button" className="text-button"
        disabled={disabled || locked || links.length >= MAX_EVIDENCE_ITEMS}
        aria-disabled={addingBlocked || undefined} onClick={() => {
          if (addingBlocked) return;
          focus.current = "link";
          update((current) => ({ ...current, links: [...current.links, { kind: "Screenshot", revision: "After", url: "" }] }));
        }}><Plus size={14} />Add link</button>
      <button ref={addMeasurement} type="button" className="text-button"
        disabled={disabled || locked || measurements.length >= MAX_EVIDENCE_ITEMS}
        aria-disabled={addingBlocked || undefined} onClick={() => {
          if (addingBlocked) return;
          focus.current = "measurement";
          update((current) => ({ ...current, measurements: [...current.measurements, { name: "", before: "", after: "", unit: "" }] }));
        }}><Plus size={14} />Add measurement</button>
    </div>}
  </>;
}

function RevisionNotice({ draft, disabled, decision, review }: {
  draft: PullRequestDraftState;
  disabled: boolean;
  decision: Ref<HTMLButtonElement>;
  review: (keep: boolean) => void;
}) {
  const { selected: evidence, observed, changed, otherTarget } = draft;
  if (!evidence || !observed || (!changed && !evidence.reviewedSource)) return null;
  if (otherTarget) return <p role="alert" className="commit-review-warning">
    The repository or branch changed. Copy any edits you need and reopen the form for the new target.
  </p>;
  const { source } = evidence;
  return <div className="pr-draft-actions">
    <span role={changed ? "alert" : "status"} className="commit-review-warning">
      {changed && source.head === observed.head && source.baseHead === observed.baseHead
        ? "The branch and base returned to the original revisions. " : ""}
      {source.head !== observed.head
        ? `Captured at ${source.head.slice(0, 8)}. The branch is now ${observed.head.slice(0, 8)}. `
        : ""}
      {source.baseHead !== observed.baseHead
        ? `The base moved from ${source.baseHead.slice(0, 8)} to ${observed.baseHead.slice(0, 8)}. `
        : ""}
      {draft.invalid ? "Remove incomplete evidence before continuing."
        : changed ? "Keep the original revisions or remove the evidence." : "Keeping the original revisions."}
    </span>
    {changed && <button className="text-button" type="button" ref={draft.invalid ? undefined : decision}
      disabled={disabled || Boolean(draft.invalid)} aria-disabled={Boolean(draft.loading) || undefined} onClick={() => review(true)}>
      Keep
    </button>}
    <button className="text-button" type="button" ref={draft.invalid ? decision : undefined}
      disabled={disabled} aria-disabled={Boolean(draft.loading) || undefined} onClick={() => review(false)}>
      Remove evidence
    </button>
  </div>;
}

export function PullRequestDescription({ draft, busy }: {
  draft: PullRequestDraftState;
  busy: boolean;
}): React.JSX.Element {
  const id = useId();
  const { evidence, preview, setPreview, expanded, setExpanded, loading, read, count } = draft;
  const checkRevision = useRef<HTMLButtonElement>(null);
  const decision = useRef<HTMLButtonElement>(null);
  const pending = busy || Boolean(loading);
  const source = evidence?.source;
  const showFields = expanded && !preview;
  useLayoutEffect(() => {
    const active = document.activeElement;
    if ((draft.changed || draft.failure) && (active === document.body || !active?.isConnected || active.matches(":disabled"))) {
      (decision.current ?? checkRevision.current)?.focus();
    }
  }, [draft.changed, draft.failure]);
  const review = (keep: boolean): void => {
    if (pending) return;
    draft.review(keep);
    checkRevision.current?.focus();
  };
  return <div className="pr-draft-editor">
    <div className="dialog-field">
      <div className="pr-draft-actions">
        <label htmlFor={id}>Description</label>
        {draft.canPrepare && !draft.templateDone && !preview && (
          <button type="button" className="text-button" disabled={busy || draft.changed}
            aria-disabled={Boolean(loading) || undefined} onClick={() => { if (!pending) void read("template"); }}>
            {loading === "template" && <LoadingMark label="Reading template" />}Insert template
          </button>
        )}
        <div className="pr-view-switch" role="group" aria-label="Description view">
          <button className="text-button" type="button" aria-pressed={!preview}
            disabled={busy} aria-disabled={Boolean(loading) || undefined}
            onClick={() => { if (!pending) setPreview(false); }}>Write</button>
          <button className="text-button" type="button" aria-pressed={preview}
            disabled={busy || Boolean(draft.invalid)} aria-disabled={Boolean(loading) || undefined}
            onClick={() => { if (!pending) setPreview(true); }}>Preview</button>
        </div>
      </div>
      {preview ? (
        <textarea id={id} readOnly aria-label="Final description" className="pr-final-body"
          value={draft.finalBody} rows={17} placeholder="No description" />
      ) : (
        <textarea id={id} ref={draft.textarea} value={draft.body}
          maxLength={MAX_PULL_REQUEST_BODY_BYTES} rows={7}
          placeholder="Summary, verification, and review notes"
          disabled={busy || loading === "submit"}
          onChange={(event) => draft.setBody(event.target.value)} />
      )}
    </div>
    {draft.templateNote && <p className="commit-stage-note" role="status">{draft.templateNote}</p>}
    {draft.tooLarge && <p className="dialog-error" role="alert">Shorten the final description to 64 KiB or less.</p>}
    {(draft.canPrepare || evidence || draft.failure) && <div className="pr-draft-actions pr-evidence-heading">
      {!preview && <button type="button" className="text-button" aria-expanded={expanded}
        disabled={busy} aria-disabled={Boolean(loading) || undefined} onClick={() => {
          if (pending) return;
          setExpanded(!expanded);
          if (!expanded && !draft.selected) void read("evidence");
        }}>
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        {count ? `Evidence (${count})` : "Add evidence"}
      </button>}
      {source && (expanded || draft.selected) && <span className="pr-source">
        {source.repository} · {source.baseBranch} {source.baseHead.slice(0, 8)} → {source.branch} {source.head.slice(0, 8)}
      </span>}
      {loading && loading !== "template" && <LoadingMark label="Checking revision" />}
      {(evidence || draft.failure || loading === "refresh") && <button ref={checkRevision}
        className="text-button" type="button" disabled={busy || !draft.canPrepare}
        aria-disabled={Boolean(loading) || undefined} onClick={() => { if (!pending) void read("refresh"); }}>Check revision</button>}
    </div>}
    {draft.failure && <p role="alert" className="commit-review-warning">{draft.failure}</p>}
    <RevisionNotice draft={draft} disabled={busy} decision={decision} review={review} />
    {showFields && evidence && <>
      <p className="commit-stage-note">Links are published with the PR. Local files are not uploaded.</p>
      <EvidenceFields evidence={evidence} update={draft.updateEvidence}
        disabled={busy || loading === "submit"} locked={draft.changed || Boolean(evidence.reviewedSource)}
        addingBlocked={Boolean(loading || draft.failure || !draft.canPrepare)} />
    </>}
    {draft.validationMessage && <p role="alert" className="dialog-error">{draft.validationMessage}</p>}
  </div>;
}
