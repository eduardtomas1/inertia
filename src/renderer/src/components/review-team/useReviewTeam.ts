import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { ModelBackendProfileView, ModelSelection, ProviderInfo } from "@shared/contracts";
import type {
  ReviewSource, ReviewTeam, ReviewTeamDraft, ReviewTeamInspection, ReviewTeamState,
} from "@shared/review-teams";
import { resultEvent, type CommandRunner, type CommandWithoutId } from "../../lib/runtimeCommands";
import { COMPOSER_PREFILL_UNAVAILABLE, insertReviewDraft } from "../../utils/composerPrefill";

export interface ReviewTeamContext {
  selection: ModelSelection;
  profiles: readonly ModelBackendProfileView[];
  providers: readonly ProviderInfo[];
  claudeMaxBudgetUsd?: number | null;
  onSetup(): void;
  onDrafted(): void;
}

export interface ReviewTeamDialogProps extends ReviewTeamContext {
  projectId: string;
  conversationId: string;
  repositoryPath: string;
  authorityRef: string;
  clean: boolean;
  run: CommandRunner;
  onClose(): void;
}

type View = "plan" | "editor" | "report";
const reference = ({ id, revision }: ReviewTeam) => ({ id, revision });
const message = (error: unknown) => error instanceof Error ? error.message : "The review could not be loaded.";

export function useReviewTeam(props: ReviewTeamDialogProps) {
  const { projectId, conversationId, repositoryPath, authorityRef, run, clean } = props;
  const scope = useMemo(() => ({ projectId, conversationId, repositoryPath }), [projectId, conversationId, repositoryPath]);
  const [state, setState] = useState<ReviewTeamState | null>(null);
  const [selectedId, setSelectedId] = useState<string>();
  const [view, setView] = useState<View>("plan");
  const [source, setSource] = useState<ReviewSource>({ kind: clean ? "commit" : "changes" });
  const [inspection, setInspection] = useState<{ key: string; value: ReviewTeamInspection }>();
  const [error, setError] = useState<string>();
  const [pollError, setPollError] = useState<{ runId: string; message: string }>();
  const [busy, setBusy] = useState(false);
  const [startingId, setStartingId] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const mounted = useRef(false);
  const runner = useRef(run);
  const mutation = useRef(false);
  const activeRunId = startingId ?? state?.activeRunId;
  const ready = state !== null;
  const inspectionKey = JSON.stringify([projectId, conversationId, repositoryPath, source]);
  const current = inspection?.key === inspectionKey ? inspection.value : undefined;
  const selected = selectedId ? state?.teams.find((team) => team.id === selectedId) : state?.teams[0];

  useLayoutEffect(() => { runner.current = run; }, [run]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const request = useCallback(async (command: CommandWithoutId) =>
    resultEvent(await runner.current(command.type, command, { passive: true, reportError: false })).result, []);

  const showReport = useCallback((next: ReviewTeamState) => {
    setState(next);
    if (next.report) {
      setSource(next.report.pin.source);
      setSelectedId(next.report.team.id);
    }
    setView(next.report || next.activeRunId ? "report" : "plan");
  }, []);

  const load = useCallback(async (runId?: string) => {
    const data = await request({ type: "review.team.read", payload: { ...scope, runId } });
    if (data.kind !== "review.team.state") throw new Error("The review could not be loaded.");
    return data;
  }, [scope, request]);

  useEffect(() => {
    let cancelled = false;
    void load().then((data) => {
      if (!cancelled) showReport(data);
    }, (cause: unknown) => { if (!cancelled) setError(message(cause)); });
    return () => { cancelled = true; };
  }, [load, showReport]);

  useEffect(() => {
    if (!activeRunId) return;
    let cancelled = false;
    let timer: number;
    const poll = async (): Promise<void> => {
      try {
        const next = await load(activeRunId);
        if (cancelled) return;
        setPollError(undefined);
        if (next.report || !next.activeRunId) setState(next);
        if (!next.activeRunId && !startingId) {
          showReport(next);
          setRefresh((value) => value + 1);
          return;
        }
      } catch (cause) {
        if (!cancelled) setPollError({ runId: activeRunId, message: message(cause) });
      }
      if (!cancelled) timer = window.setTimeout(() => void poll(), 1_000);
    };
    timer = window.setTimeout(() => void poll(), 500);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [activeRunId, startingId, load, showReport]);

  useEffect(() => {
    if (!ready || activeRunId || view === "editor") return;
    let cancelled = false;
    const check = async () => {
      try {
        const data = await request({ type: "review.team.inspect", payload: { ...scope, authorityRef, source } });
        if (data.kind !== "review.team.inspection") throw new Error("The diff could not be verified.");
        if (!cancelled) setInspection({ key: inspectionKey, value: data });
      } catch (cause) {
        if (!cancelled) {
          setInspection({ key: inspectionKey, value: {
            kind: "review.team.inspection", head: null, pin: null, reason: message(cause), branches: [],
          } });
        }
      }
    };
    void check();
    const onFocus = () => setRefresh((value) => value + 1);
    window.addEventListener("focus", onFocus);
    return () => { cancelled = true; window.removeEventListener("focus", onFocus); };
  }, [scope, authorityRef, source, view, request, inspectionKey, refresh, activeRunId, ready]);

  const perform = async (operation: () => Promise<void>): Promise<void> => {
    if (mutation.current) return;
    mutation.current = true;
    setError(undefined);
    setBusy(true);
    try {
      await operation();
    } catch (cause) {
      setError(message(cause));
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  };
  const save = (draft: ReviewTeamDraft, editing?: ReviewTeam) => perform(async () => {
    const data = await request({
      type: "review.team.save", payload: { ...scope, draft, expected: editing ? reference(editing) : undefined },
    });
    if (data.kind !== "review.team.state") throw new Error("The review team could not be saved.");
    setState(data);
    setSelectedId(data.teams.find((item) => item.name === draft.name.trim())?.id);
    setView("plan");
  });
  const remove = (team: ReviewTeam) => perform(async () => {
    const data = await request({ type: "review.team.delete", payload: { ...scope, expected: reference(team) } });
    if (data.kind !== "review.team.state") throw new Error("The review team could not be removed.");
    setState(data);
    setSelectedId(undefined);
    setView("plan");
  });
  const launching = useRef(false);
  const start = async () => {
    if (view !== "plan" || launching.current || mutation.current || busy || activeRunId || !selected || !current?.pin) return;
    const runId = crypto.randomUUID();
    launching.current = true;
    setStartingId(runId);
    setError(undefined);
    setView("report");
    try {
      const data = await request({
        type: "review.team.start",
        payload: {
          ...scope, authorityRef, runId, expected: current.pin, team: reference(selected),
          expectedClaudeBudgetUsd: props.claudeMaxBudgetUsd ?? null,
        },
      });
      if (data.kind !== "review.team.state") throw new Error("The review did not return a report.");
      showReport(data);
    } catch (cause) {
      setError(message(cause));
      setView("plan");
      setState((previous) => previous ? { ...previous, activeRunId: null } : null);
    } finally {
      launching.current = false;
      setStartingId(undefined);
      setRefresh((value) => value + 1);
    }
  };
  const stop = () => perform(async () => {
    if (!activeRunId) return;
    await request({ type: "review.team.cancel", payload: { ...scope, runId: activeRunId } });
  });
  const draftFixes = (runId: string, findings: number[]) => perform(async () => {
    try {
      const data = await request({ type: "review.team.draft", payload: { ...scope, authorityRef, runId, findings } });
      if (!mounted.current) return;
      if (data.kind !== "review.team.draft" || data.conversationId !== conversationId || data.runId !== runId) {
        throw new Error("The review changed before the draft was ready.");
      }
      const delivery = insertReviewDraft({ conversationId, text: data.text });
      if (delivery === "too-long") throw new Error("The combined draft is too long. Choose fewer findings or shorten the existing draft.");
      if (delivery === "busy") throw new Error("The message box is busy. Wait for this chat to become idle.");
      if (delivery !== "inserted") throw new Error(COMPOSER_PREFILL_UNAVAILABLE);
      props.onClose();
      props.onDrafted();
    } catch (cause) {
      setRefresh((value) => value + 1);
      throw cause;
    }
  });

  return {
    state, selected, setSelectedId, source, setSource, view, setView, current, setError, busy, activeRunId,
    error: error ?? (pollError?.runId === activeRunId ? pollError?.message : undefined),
    start, stop, save, remove, draftFixes,
    history: (runId?: string) => perform(async () => showReport(await load(runId))),
    reload: () => perform(async () => {
      const data = await load(view === "report" ? state?.report?.id : undefined);
      if (view === "report" || !state) showReport(data);
      else setState(data);
      setRefresh((value) => value + 1);
    }),
  };
}
