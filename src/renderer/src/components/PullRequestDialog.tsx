import { GitPullRequest } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useNativePreviewSuspension } from "../hooks/useNativePreviewSuspension";
import { resultEvent, type CommandRunner } from "../lib/runtimeCommands";
import { captureModalFocus, focusModalInitially } from "../utils/modalFocus";
import type { GitForge } from "@shared/contracts";
import { DialogShell } from "./DialogShell";
import { PullRequestDescription } from "./PullRequestDescription";
import { usePullRequestDraft } from "./usePullRequestDraft";
import { LoadingMark } from "./ui";

export interface PullRequestDialogProps {
  open: boolean;
  initialTitle: string;
  busy: boolean;
  projectId: string;
  conversationId?: string;
  repositoryPath?: string;
  authorityRef?: string;
  target?: string;
  revision?: string;
  forge?: GitForge;
  run: CommandRunner;
  onClose: () => void;
}

export function PullRequestDialog(props: PullRequestDialogProps): React.JSX.Element | null {
  if (!props.open) return null;
  const { projectId, conversationId, repositoryPath, forge } = props;
  return <OpenPullRequestDialog key={JSON.stringify([projectId, conversationId, repositoryPath, forge ?? "github"])} {...props} />;
}

function OpenPullRequestDialog({
  initialTitle,
  busy,
  projectId,
  conversationId,
  repositoryPath,
  authorityRef,
  target,
  revision,
  forge = "github",
  run,
  onClose,
}: PullRequestDialogProps): React.JSX.Element | null {
  const [openingTarget] = useState(target);
  const switched = Boolean(target && openingTarget && target !== openingTarget);
  const unavailable = Boolean(repositoryPath && !authorityRef);
  const [title, setTitle] = useState(initialTitle);
  const [draft, setDraft] = useState(true);
  const [confirmClose, setConfirmClose] = useState(false);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [completionNotice, setCompletionNotice] = useState<
    "open-failed" | "copied" | "copy-failed" | null
  >(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  const openingBrowser = useRef(false);
  const active = useRef(false);
  const resumeEditing = useRef(false);
  const hasEdits = useRef(false);
  const createdUrlRef = useRef<HTMLInputElement>(null);
  const primaryActionRef = useRef<HTMLButtonElement>(null);
  const initialTitleRef = useRef(initialTitle);
  const description = usePullRequestDraft({
    projectId, conversationId, repositoryPath, authorityRef, revision, run,
    busy: busy || Boolean(createdUrl) || confirmClose || switched,
  });
  const integrated = forge === "github";
  const edited = integrated && !createdUrl && Boolean(
    title !== initialTitleRef.current || description.body || description.count || !draft,
  );
  useNativePreviewSuspension(!switched);
  useLayoutEffect(() => {
    active.current = !switched;
    if (switched) onClose();
    return () => { active.current = false; };
  }, [switched, onClose]);
  useLayoutEffect(() => { hasEdits.current = edited; }, [edited]);
  useLayoutEffect(() => {
    if (confirmClose) keepEditingRef.current?.focus();
    else if (createdUrl) createdUrlRef.current?.focus();
    else if (resumeEditing.current) {
      resumeEditing.current = false;
      titleRef.current?.focus();
    }
  }, [confirmClose, createdUrl]);
  useEffect(() => {
    const restoreFocus = captureModalFocus(false);
    const timer = window.setTimeout(() => {
      if (active.current) focusModalInitially(titleRef.current ?? primaryActionRef.current);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      restoreFocus();
    };
  }, []);
  if (switched) return null;
  const forgeLabel = forge === "gitlab" ? "GitLab" : forge === "bitbucket" ? "Bitbucket" : "GitHub";
  const dismiss = (): void => {
    if (busy || submitting.current || description.loading === "submit") return;
    if (confirmClose) {
      resumeEditing.current = true;
      setConfirmClose(false);
    } else if (edited) {
      setConfirmClose(true);
    } else {
      onClose();
    }
  };
  const submit = async (): Promise<void> => {
    if (!title.trim() || busy || unavailable || submitting.current || openingBrowser.current || description.blocked) return;
    if (description.selected && !await description.read("submit")) return;
    if (!active.current || submitting.current) return;
    submitting.current = true;
    try {
      const event = resultEvent(await run("git.pr.create", {
        type: "git.pr.create",
        payload: {
          projectId,
          conversationId,
          repositoryPath,
          authorityRef,
          title: title.trim(),
          body: description.body,
          ...(description.selected ? { evidence: description.selected } : {}),
          draft,
        },
      }));
      if (!active.current || event.result.kind !== "external.url") return;
      try {
        await window.inertia.openExternal(event.result.url);
        if (active.current) onClose();
      } catch {
        if (!active.current) return;
        setCreatedUrl(event.result.url);
        setCompletionNotice("open-failed");
      }
    } catch (error) {
      if (active.current && description.selected) description.invalidate(error);
    } finally {
      submitting.current = false;
    }
  };
  const openCreatedPullRequest = async (): Promise<void> => {
    if (!createdUrl) return;
    try {
      await window.inertia.openExternal(createdUrl);
      if (active.current) onClose();
    } catch {
      if (active.current) setCompletionNotice("open-failed");
    }
  };
  const copyCreatedPullRequest = async (): Promise<void> => {
    if (!createdUrl) return;
    try {
      const copied = await window.inertia.copyText(createdUrl);
      if (active.current) setCompletionNotice(copied ? "copied" : "copy-failed");
    } catch {
      if (active.current) setCompletionNotice("copy-failed");
    }
  };
  const openBrowser = async (): Promise<void> => {
    if (busy || unavailable || submitting.current || openingBrowser.current || description.loading) return;
    openingBrowser.current = true;
    try {
      const event = resultEvent(await run("git.pr.open", {
        type: "git.pr.open",
        payload: { projectId, conversationId, repositoryPath, authorityRef },
      }));
      if (!active.current || event.result.kind !== "external.url") return;
      await window.inertia.openExternal(event.result.url);
      if (active.current && !hasEdits.current) onClose();
    } catch {
      return;
    } finally {
      openingBrowser.current = false;
    }
  };
  return createPortal(
    <DialogShell
      className="pull-request-shell"
      titleId="pull-request-dialog-title"
      title={integrated ? "Create GitHub pull request" : `Open ${forgeLabel} ${forge === "gitlab" ? "merge" : "pull"} request`}
      description={integrated ? "Uses your local GitHub CLI sign-in. Nothing is sent through Inertia infrastructure." : `Continue in ${forgeLabel} using the current branch and selected Git remote.`}
      closeLabel="Close pull request dialog"
      closeDisabled={busy || description.loading === "submit"}
      onClose={dismiss}
      onDismiss={dismiss}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) {
          event.preventDefault();
          event.stopPropagation();
          dismiss();
        }
      }}
      footerStart={confirmClose ? "Discard this draft?" : undefined}
      footer={confirmClose ? <>
        <button ref={keepEditingRef} type="button" className="secondary-button" onClick={dismiss}>Keep editing</button>
        <button type="button" className="secondary-button is-danger" onClick={onClose}>Discard draft</button>
      </> : createdUrl ? <>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => { void copyCreatedPullRequest(); }}>Copy link</button>
        <button ref={primaryActionRef} type="button" className="primary-button dialog-primary" disabled={busy} onClick={() => { void openCreatedPullRequest(); }}><GitPullRequest size={14} /><span>Try opening GitHub</span></button>
      </> : <>
        {integrated && <button type="button" className="secondary-button" disabled={busy || unavailable}
          aria-disabled={Boolean(description.loading) || undefined} onClick={() => { void openBrowser(); }}>Open browser flow</button>}
        <button ref={primaryActionRef} type="button" className="primary-button dialog-primary"
          disabled={busy || unavailable || (integrated && (!title.trim() || (description.blocked && description.loading !== "submit")))}
          aria-disabled={description.loading === "submit" || undefined}
          onClick={() => { void (integrated ? submit() : openBrowser()); }}>
          {busy ? <LoadingMark label={integrated ? "Creating pull request" : "Opening browser flow"} /> : <GitPullRequest size={14} />}
          <span>{integrated ? "Create pull request" : `Open in ${forgeLabel}`}</span>
        </button>
      </>}
    >
      {createdUrl ? <>
        <p className="commit-review-warning" role="alert">
          The pull request was created, but Inertia could not open it in your browser. Do not create it again; copy the verified link or retry opening it.
        </p>
        <label className="dialog-field">
          <span>Created pull request</span>
          <input ref={createdUrlRef} value={createdUrl} readOnly aria-label="Created pull request link" />
        </label>
        {completionNotice === "copied" && (
          <p className="commit-stage-note" role="status">Pull request link copied.</p>
        )}
        {completionNotice === "copy-failed" && (
          <p className="commit-review-warning" role="alert">
            The link could not be copied automatically. Select it above and copy it manually.
          </p>
        )}
      </> : integrated && <label className="dialog-field">
        <span>Title</span>
        <input
          ref={titleRef}
          value={title}
          maxLength={256}
          placeholder="Describe this pull request"
          disabled={busy || confirmClose || description.loading === "submit"}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>}
      {!createdUrl && integrated && <PullRequestDescription draft={description} busy={busy || confirmClose} />}
      {!createdUrl && unavailable && <p className="commit-review-warning" role="status">
        Waiting for repository status. You can keep editing this draft.
      </p>}
      {!createdUrl && integrated && <label className="pull-request-draft">
        <input
          type="checkbox"
          checked={draft}
          disabled={busy || confirmClose || description.loading === "submit"}
          onChange={(event) => setDraft(event.target.checked)}
        />
        <span>Create as draft</span>
      </label>}
      {!createdUrl && <p className="commit-stage-note">{integrated
        ? edited ? "The browser flow opens separately and leaves this draft here." : "Push the branch first. If GitHub CLI is unavailable, continue in your browser."
        : "Inertia constructs the provider-hosted request URL locally and does not receive hosting credentials."}</p>}
    </DialogShell>,
    document.body,
  );
}

export default PullRequestDialog;
