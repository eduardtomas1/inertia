import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import {
  PULL_REQUEST_HEAD_MISMATCH,
  PULL_REQUEST_SOURCE_CHANGED,
  evidenceError,
  pullRequestBody,
  pullRequestBodyFits,
  samePullRequestSource,
  samePullRequestTarget,
  type PullRequestEvidence,
  type PullRequestSource,
} from "@shared/pull-request-draft";
import { resultEvent, type CommandRunner } from "../lib/runtimeCommands";

type ReadPurpose = "template" | "evidence" | "refresh" | "submit";

const cliUnavailable = "GitHub CLI is not installed or could not be started.";
const repositoryMoved = "The GitHub repository moved. Update the remote and check the revision again.";
const verificationFailed = "Could not verify the revision. Check your GitHub CLI sign-in and make sure this branch is pushed.";
const focusRefreshIntervalMs = 2_000;

function readFailure(error: unknown, fallback = verificationFailed): string {
  const message = error instanceof Error ? error.message : "";
  if (message.startsWith("gh is not installed or could not be started.")) return cliUnavailable;
  if (message.startsWith("This filesystem authorization expired or no longer matches the request.")) {
    return "Repository access has changed. Copy your draft, refresh Changes and reopen the form.";
  }
  return [PULL_REQUEST_HEAD_MISMATCH, PULL_REQUEST_SOURCE_CHANGED, cliUnavailable, repositoryMoved]
    .find((detail) => message.startsWith(detail))
    ?? fallback;
}

interface DraftOptions {
  projectId: string;
  conversationId?: string;
  repositoryPath?: string;
  authorityRef?: string;
  revision?: string;
  run: CommandRunner;
  busy: boolean;
}

function insertTemplate(text: string, cursor: number, template: string) {
  const before = text.slice(0, cursor);
  const after = text.slice(cursor);
  const leading = before && !before.endsWith("\n\n") ? before.endsWith("\n") ? "\n" : "\n\n" : "";
  const trailing = after && !after.startsWith("\n\n") ? after.startsWith("\n") ? "\n" : "\n\n" : "";
  const inserted = before + leading + template.trimEnd();
  return { body: inserted + trailing + after, caret: inserted.length };
}

export function usePullRequestDraft({
  projectId, conversationId, repositoryPath, authorityRef, run, revision, busy,
}: DraftOptions) {
  const [body, setBody] = useState("");
  const [preview, setPreview] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<PullRequestEvidence>();
  const [observed, setObserved] = useState<PullRequestSource>();
  const [templateNote, setTemplateNote] = useState("");
  const [templateDone, setTemplateDone] = useState(false);
  const [failure, setFailure] = useState("");
  const [loading, setLoading] = useState<ReadPurpose | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  const pending = useRef<symbol | null>(null);
  const context = JSON.stringify([authorityRef, revision]);
  const previousContext = useRef(context);
  const needsRefresh = useRef(false);
  const canPrepare = Boolean(repositoryPath && authorityRef);
  const hasSelection = Boolean(selected);
  const tracking = expanded || hasSelection;
  const evidence: PullRequestEvidence | undefined = selected ?? (observed && { source: observed, links: [], measurements: [] });
  const count = selected ? selected.links.length + selected.measurements.length : 0;
  const expected = selected?.reviewedSource ?? selected?.source;
  const changed = Boolean(expected && observed && !samePullRequestSource(expected, observed));
  const otherTarget = Boolean(expected && observed && !samePullRequestTarget(expected, observed));
  const invalid = selected && evidenceError(selected);
  const validationMessage = invalid && selected && evidenceError({
    ...selected,
    links: selected.links.filter(({ url }) => url.trim()),
    measurements: selected.measurements.filter(({ name, before, after, unit }) =>
      [name, before, after, unit].some((value) => value.trim())),
  });
  const finalBody = pullRequestBody(body, selected);
  const tooLarge = !pullRequestBodyFits(finalBody);
  const blocked = Boolean(loading || changed || invalid || tooLarge || (selected && failure));

  useLayoutEffect(() => () => { pending.current = null; }, []);

  useLayoutEffect(() => {
    const editor = textarea.current;
    if (!templateDone || !editor) return;
    if (document.activeElement === document.body || !document.activeElement?.isConnected) editor.focus();
    if (caret.current !== null) editor.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [templateDone]);

  const read = useCallback(async (purpose: ReadPurpose): Promise<boolean> => {
    if (pending.current || !repositoryPath || !authorityRef || busy) return false;
    const request = Symbol();
    pending.current = request;
    setLoading(purpose);
    setFailure("");
    try {
      const { result } = resultEvent(await run("git.pr.prepare", {
        type: "git.pr.prepare",
        payload: { projectId, conversationId, repositoryPath, authorityRef, includeTemplate: purpose === "template" },
      }, { passive: true, reportError: false }));
      if (pending.current !== request) return false;
      if (result.kind !== "git.pr.prepare") throw new Error();
      const { source, template, templateUnavailable } = result.draft;
      if (purpose !== "template" || tracking) setObserved(source);
      if (expected && !samePullRequestSource(expected, source)) return false;
      if (purpose !== "template") return true;
      if (!template) {
        setTemplateDone(!templateUnavailable);
        setTemplateNote(templateUnavailable
          ? "The template is unavailable. Use a regular UTF-8 file of up to 16 KiB."
          : `No project template found on ${source.baseBranch}.`);
        return true;
      }
      const editor = textarea.current;
      if (!editor) return false;
      if (!editor.value.includes(template.body.trimEnd())) {
        const next = insertTemplate(editor.value, editor.selectionStart, template.body);
        if (!pullRequestBodyFits(pullRequestBody(next.body, selected))) {
          setTemplateNote("The template would exceed the 64 KiB description limit. Shorten the description and try again.");
          return false;
        }
        caret.current = next.caret;
        setBody(next.body);
      }
      setTemplateDone(true);
      setTemplateNote(`${template.path} from ${source.baseBranch} · ${source.baseHead.slice(0, 8)}`);
      return true;
    } catch (error) {
      if (pending.current === request) setFailure(readFailure(error));
      return false;
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setLoading(null);
      }
    }
  }, [authorityRef, busy, conversationId, expected, projectId, repositoryPath, run, selected, tracking]);

  useLayoutEffect(() => {
    if (context !== previousContext.current) {
      previousContext.current = context;
      pending.current = null;
      setLoading(null);
      needsRefresh.current = tracking;
    }
    if (!needsRefresh.current || busy || !canPrepare) return;
    needsRefresh.current = false;
    if (tracking) void read("refresh");
  }, [busy, canPrepare, context, read, tracking]);

  const refreshOnFocus = useEffectEvent(() => { void read("refresh"); });
  useEffect(() => {
    if (!tracking || busy || !canPrepare) return;
    let lastFocus = -Infinity;
    const refresh = (): void => {
      const now = performance.now();
      if (pending.current || now - lastFocus < focusRefreshIntervalMs) return;
      lastFocus = now;
      refreshOnFocus();
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [busy, canPrepare, context, hasSelection, tracking]);

  const updateEvidence = (change: (current: PullRequestEvidence) => PullRequestEvidence): void => {
    if (!observed || changed || selected?.reviewedSource || busy || loading === "submit") return;
    setSelected((current) => {
      const next = change(current ?? { source: observed, links: [], measurements: [] });
      return next.links.length || next.measurements.length ? next : undefined;
    });
  };

  const review = (keep: boolean): void => {
    if (!observed || !selected || otherTarget || loading || busy || (keep && invalid)) return;
    setSelected((current) => keep && current ? {
      ...current, reviewedSource: samePullRequestSource(current.source, observed) ? undefined : observed,
    } : undefined);
  };

  return {
    body, setBody, preview, setPreview, expanded, setExpanded, textarea, loading, read,
    count, evidence, selected, updateEvidence, observed, changed, otherTarget, review,
    templateNote, templateDone, failure, invalid, validationMessage, tooLarge, finalBody, blocked, canPrepare,
    invalidate: (error: unknown) => setFailure(readFailure(error, "Check the revision again before submitting your evidence.")),
  };
}

export type PullRequestDraftState = ReturnType<typeof usePullRequestDraft>;
