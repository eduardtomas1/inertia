import { INTERFACE_LOCALE } from "../lib/locale";
import { CircleAlert, ExternalLink, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type {
  GitPreMergeConfidence,
  ServerEvent,
} from "@shared/contracts";
import type { PullRequestFollow } from "@shared/pull-request-follow";
import { useBusyTriggerFocus } from "../hooks/useBusyTriggerFocus";
import { useNativePreviewSuspension } from "../hooks/useNativePreviewSuspension";
import type { CommandWithoutId } from "../lib/runtimeCommands";
import { resultEvent } from "../lib/runtimeCommands";
import { captureModalFocus } from "../utils/modalFocus";
import { DialogShell } from "./DialogShell";
import { FollowPullRequestButton } from "./pull-request-follow/FollowPullRequestButton";
import { followedEvidenceChanged } from "./pull-request-follow/followActions";
import { ConfidenceSummary, HostedChecks } from "./PreMergeChecks";
import { IconButton, LoadingMark } from "./ui";
import "./PreMergeConfidenceDialog.css";

const EVIDENCE_FRESH_MS = 60_000;

interface PreMergeConfidenceDialogProps {
  open: boolean;
  projectId: string;
  conversationId?: string;
  pullRequestFollow?: PullRequestFollow;
  repositoryPath: string;
  authorityRef: string;
  run: (key: string, command: CommandWithoutId) => Promise<ServerEvent>;
  onClose: () => void;
}

function shortHead(head: string | null): string {
  return head?.slice(0, 8) ?? "unavailable";
}

function sentenceCase(value: string): string {
  return `${value.charAt(0).toLocaleUpperCase("en-US")}${value.slice(1).replace(/-/gu, " ")}`;
}

function FactSource({ kind, children }: {
  kind: "local" | "github" | "claim";
  children: React.ReactNode;
}): React.JSX.Element {
  return <span className={`pre-merge-source is-${kind}`}>{children}</span>;
}

export function PreMergeConfidenceDialog({
  open,
  projectId,
  conversationId,
  pullRequestFollow,
  repositoryPath,
  authorityRef,
  run,
  onClose,
}: PreMergeConfidenceDialogProps): React.JSX.Element | null {
  const [report, setReport] = useState<{ snapshot: GitPreMergeConfidence; followAtStart?: PullRequestFollow } | null>(null);
  const snapshot = report?.snapshot ?? null;
  const [invalidated, setInvalidated] = useState(false);
  const [lastSuccessfulAt, setLastSuccessfulAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const requestRevision = useRef(0);
  const closeRef = useRef<HTMLButtonElement>(null);
  const refreshRef = useRef<HTMLButtonElement>(null);
  const holdRefreshFocus = useBusyTriggerFocus(loading, closeRef, refreshRef);
  useNativePreviewSuspension(open);

  const followOnOpen = useEffectEvent(() => pullRequestFollow);
  const load = useCallback(async (followAtStart?: PullRequestFollow): Promise<void> => {
    const revision = ++requestRevision.current;
    setLoading(true);
    setError(null);
    try {
      const event = resultEvent(await run("git.pr.confidence", {
        type: "git.pr.confidence",
        payload: {
          projectId,
          conversationId,
          repositoryPath,
          authorityRef,
        },
      }));
      if (event.result.kind !== "git.pr.confidence") {
        throw new Error("The local service returned unexpected pre-merge evidence.");
      }
      if (revision === requestRevision.current) {
        const next = event.result.confidence;
        const collected = Date.parse(next.generatedAt);
        if (next.state === "ready" && next.requiredChecks.state !== "unknown"
          && Number.isFinite(collected) && collected <= Date.now()) setLastSuccessfulAt(collected);
        setReport({ snapshot: next, followAtStart });
        setInvalidated(false);
        setClock(Date.now());
      }
    } catch (reason) {
      if (revision === requestRevision.current) {
        setReport(null);
        setError(reason instanceof Error
          ? reason.message
          : "Pre-merge evidence could not be loaded.");
      }
    } finally {
      if (revision === requestRevision.current) setLoading(false);
    }
  }, [authorityRef, conversationId, projectId, repositoryPath, run]);

  const openExternal = useCallback(async (url: string): Promise<void> => {
    try {
      await window.inertia.openExternal(url);
    } catch {
      setError("The verified GitHub link could not be opened.");
    }
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    setReport(null);
    setLastSuccessfulAt(null);
    setError(null);
    void load(followOnOpen());
    const restoreFocus = captureModalFocus(false);
    closeRef.current?.focus();
    return () => {
      requestRevision.current += 1;
      restoreFocus();
    };
  }, [load, open]);

  const generatedAt = snapshot ? Date.parse(snapshot.generatedAt) : null;
  if (!invalidated && followedEvidenceChanged(pullRequestFollow, snapshot, report?.followAtStart)) setInvalidated(true);
  const stale = generatedAt !== null && (invalidated || !Number.isFinite(generatedAt)
    || generatedAt > clock || clock - generatedAt >= EVIDENCE_FRESH_MS);
  const lastCheckStale = lastSuccessfulAt !== null
    && (lastSuccessfulAt > clock || clock - lastSuccessfulAt >= EVIDENCE_FRESH_MS);
  const freshSince = lastSuccessfulAt !== null && !lastCheckStale
    ? lastSuccessfulAt : stale ? null : generatedAt;
  useEffect(() => {
    if (!open || freshSince === null) return;
    const updateClock = (): void => setClock(Date.now());
    const checkExpiry = (): void => {
      const current = Date.now();
      if (current < freshSince || current - freshSince >= EVIDENCE_FRESH_MS) setClock(current);
    };
    const timer = window.setTimeout(updateClock, Math.max(1, freshSince + EVIDENCE_FRESH_MS - Date.now()));
    window.addEventListener("focus", checkExpiry);
    document.addEventListener("visibilitychange", checkExpiry);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", checkExpiry);
      document.removeEventListener("visibilitychange", checkExpiry);
    };
  }, [clock, freshSince, open]);
  useLayoutEffect(() => {
    if (stale && document.activeElement === document.body) refreshRef.current?.focus();
  }, [stale]);
  if (!open) return null;

  const confidence = loading || stale ? null : snapshot;
  const github = confidence?.github ?? null;
  const pr = snapshot?.github;
  const title = pr ? `Pull request #${pr.number}` : confidence?.state === "no-pull-request"
    ? "No open pull request" : "Pre-merge confidence";
  const description = pr ? `${pr.repository} · ${pr.headBranch} → ${pr.baseBranch}`
    : confidence?.state === "no-pull-request" ? confidence.identity.detail : "Local checkout and GitHub checks";
  const required = confidence?.requiredChecks;
  const missing = required?.state === "missing" ? required : null;
  const expectedApp = missing?.checks.length === 1 ? missing.checks[0]?.sourceAppId : null;
  const issue = loading ? null : stale
    ? "The evidence has expired. Refresh to see the current results."
    : error ?? confidence?.unavailableReason
      ?? (expectedApp ? `${missing?.detail} Expected GitHub App #${expectedApp}.` : missing?.detail);
  const retry = stale || !snapshot || required?.state === "unknown" || Boolean(missing);
  const codexThreads = confidence?.reviewThreads.filter(({ codex }) => codex) ?? [];
  const otherThreads = confidence?.reviewThreads.filter(({ codex }) => !codex) ?? [];
  const visibleFiles = confidence?.files.slice(0, 12) ?? [];
  const remainingFiles = confidence?.files.slice(12) ?? [];
  return createPortal(
    <DialogShell
      className="pre-merge-dialog"
      backdropClassName="pre-merge-backdrop"
      bodyClassName="pre-merge-scroll is-flush"
      titleId="pre-merge-title"
      title={title}
      description={description}
      descriptionId="pre-merge-headline-detail"
      closeLabel="Close pre-merge confidence"
      closeRef={closeRef}
      onClose={onClose}
      onDismiss={onClose}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
      headerActions={(
        <IconButton
          ref={refreshRef}
          label="Refresh pre-merge evidence"
          onClick={(event) => {
            holdRefreshFocus(event.currentTarget);
            void load(pullRequestFollow);
          }}
          disabled={loading}
        >
          {loading ? <LoadingMark label="Refreshing pre-merge evidence" size={16} /> : <RefreshCw size={16} />}
        </IconButton>
      )}
      footerStart={lastSuccessfulAt !== null
        ? <>Last complete check <time dateTime={new Date(lastSuccessfulAt).toISOString()}>
          {new Date(lastSuccessfulAt).toLocaleTimeString(INTERFACE_LOCALE)}
        </time>{stale || lastCheckStale ? " · stale" : ""}</>
        : loading ? "Checking GitHub…" : "No successful check yet"}
      footer={<>
        {conversationId && <FollowPullRequestButton projectId={projectId} conversationId={conversationId}
          repositoryPath={repositoryPath} authorityRef={authorityRef} run={run} setError={setError}
          confidence={snapshot} stale={stale || loading} follow={pullRequestFollow} />}
        {github && <button type="button" className="secondary-button" onClick={() => void openExternal(github.url)}><ExternalLink size={14} />Open PR #{github.number}</button>}
        <button type="button" className="primary-button" onClick={onClose}>Done</button>
      </>}
    >
      <ConfidenceSummary confidence={confidence} loading={loading} openLink={openExternal} />
      {issue && (
        <div className="pre-merge-notice" role={error ? "alert" : "status"}>
          <CircleAlert size={14} aria-hidden="true" /><span>{issue}</span>
          {retry && <button type="button" className="text-button" onClick={(event) => {
            holdRefreshFocus(event.currentTarget);
            void load(pullRequestFollow);
          }}>Retry</button>}
        </div>
      )}
      {confidence && github && (
        <>
          <HostedChecks confidence={confidence} openLink={openExternal} />
          <section className="pre-merge-section pre-merge-identity" aria-labelledby="pre-merge-identity-title">
            <div className="pre-merge-section-heading">
              <div><h3 id="pre-merge-identity-title">Commit comparison</h3><span>{confidence.identity.detail}</span></div>
              <span className={`pre-merge-state is-${confidence.identity.state}`}>{sentenceCase(confidence.identity.state)}</span>
            </div>
            <div className="pre-merge-identity-grid">
              <div>
                <FactSource kind="local">Local</FactSource>
                <strong>{confidence.local.branch ?? "Detached head"}</strong>
                <code title={confidence.local.head ?? undefined}>{shortHead(confidence.local.head)}</code>
                <small>{confidence.local.dirty ? "Uncommitted local changes" : "Working tree clean"}</small>
              </div>
              <div>
                <FactSource kind="github">GitHub</FactSource>
                <strong>{github.headBranch}</strong>
                <code title={github.head}>{shortHead(github.head)}</code>
                <small>PR #{github.number} → {github.baseBranch}</small>
              </div>
            </div>
            {confidence.local.files.length > 0 && (
              <details className="pre-merge-details">
                <summary>{confidence.local.files.length} local {confidence.local.files.length === 1 ? "file" : "files"} outside the PR head</summary>
                <ul>{confidence.local.files.map((path) => <li key={path}><code>{path}</code></li>)}</ul>
              </details>
            )}
            {confidence.local.filesTruncated && <p className="pre-merge-caution">Local changed-file evidence is truncated.</p>}
          </section>

          <section className="pre-merge-section" aria-labelledby="pre-merge-reviews-title">
            <div className="pre-merge-section-heading">
              <div>
                <h3 id="pre-merge-reviews-title">Actionable review threads</h3>
                <span>{codexThreads.length} Codex · {otherThreads.length} other unresolved</span>
              </div>
              <FactSource kind="github">GitHub</FactSource>
            </div>
            {confidence.reviewThreads.length === 0 ? (
              <p className="pre-merge-empty">{confidence.reviewThreadsTruncated ? "Review-thread evidence is incomplete." : "No unresolved, current review threads."}</p>
            ) : (
              <ul className="pre-merge-thread-list">
                {confidence.reviewThreads.map((thread) => (
                  <li key={thread.id}>
                    <div>
                      <strong>{thread.codex ? "Codex" : thread.author}</strong>
                      <code>{thread.path}{thread.line ? `:${thread.line}` : ""}</code>
                      {thread.outdated && <em>Outdated position</em>}
                    </div>
                    <p>{thread.body}</p>
                    {thread.url && <button type="button" onClick={() => void openExternal(thread.url!)}><ExternalLink size={14} />Open thread</button>}
                  </li>
                ))}
              </ul>
            )}
            {confidence.reviewThreadsTruncated && confidence.reviewThreads.length > 0 && <p className="pre-merge-caution">The review thread list is incomplete.</p>}
          </section>

          <section className="pre-merge-section" aria-labelledby="pre-merge-scope-title">
            <div className="pre-merge-section-heading">
              <div><h3 id="pre-merge-scope-title">Affected scope</h3><span>{confidence.totalFiles} remote {confidence.totalFiles === 1 ? "file" : "files"}</span></div>
              <FactSource kind="github">GitHub</FactSource>
            </div>
            <ul className="pre-merge-area-list">
              {confidence.areas.map((area) => <li key={area.name}><strong>{area.name}</strong><span>{area.files}</span></li>)}
            </ul>
            <ul className="pre-merge-file-list">
              {visibleFiles.map((file) => <li key={file.path}><code>{file.path}</code><span><b>+{file.insertions}</b><i>−{file.deletions}</i></span></li>)}
            </ul>
            {remainingFiles.length > 0 && (
              <details className="pre-merge-details">
                <summary>Show {remainingFiles.length} more loaded files</summary>
                <ul className="pre-merge-file-list">
                  {remainingFiles.map((file) => <li key={file.path}><code>{file.path}</code><span><b>+{file.insertions}</b><i>−{file.deletions}</i></span></li>)}
                </ul>
              </details>
            )}
            {confidence.filesTruncated && <p className="pre-merge-caution">The PR contains more than {confidence.files.length} files. Affected scope is truncated.</p>}
          </section>

          <section className="pre-merge-section pre-merge-evidence" aria-labelledby="pre-merge-evidence-title">
            <div className="pre-merge-section-heading">
              <h3 id="pre-merge-evidence-title">Test and release evidence</h3>
            </div>
            <div className="pre-merge-evidence-row">
              <FactSource kind="github">GitHub checks</FactSource>
              <strong>Focused test evidence</strong>
              <span>{confidence.focusedTestChecks.length > 0 ? confidence.focusedTestChecks.join(" · ") : "No exact-head focused test checks published"}</span>
            </div>
            <div className="pre-merge-evidence-row">
              <FactSource kind="github">Changed scope</FactSource>
              <strong>Changed test files</strong>
              <span>{confidence.changedTestFiles.length > 0 ? confidence.changedTestFiles.join(" · ") : "None in the loaded PR file set"}</span>
              <p className="pre-merge-evidence-note">Changed test files are scope evidence, not proof that they ran.</p>
            </div>
            <div className="pre-merge-evidence-row">
              <span aria-hidden="true" />
              <strong>Bundle delta</strong>
              <span>{confidence.bundle.summary}</span>
            </div>
            <p className="pre-merge-release-detail">{confidence.releaseReadiness.detail}</p>
          </section>

          {confidence.authorClaim && (
            <section className="pre-merge-section" aria-labelledby="pre-merge-claim-title">
              <div className="pre-merge-section-heading">
                <div><h3 id="pre-merge-claim-title">PR description</h3><span>User-entered text is shown as a claim, never as execution evidence.</span></div>
                <FactSource kind="claim">Author claim</FactSource>
              </div>
              <details className="pre-merge-details pre-merge-claim">
                <summary>View claimed summary and verification</summary>
                <pre>{confidence.authorClaim.body}</pre>
                {confidence.authorClaim.truncated && <p className="pre-merge-caution">Claim text is truncated.</p>}
              </details>
            </section>
          )}
        </>
      )}
    </DialogShell>, document.body,
  );
}
