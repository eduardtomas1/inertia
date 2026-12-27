import { useCallback, useEffect, useId, useRef, useState } from "react";
import { CircleAlert, Clock } from "lucide-react";
import type { LimitResetResult } from "@shared/limit-reset";
import type { LimitResetCommand, LimitResetCommandRunner } from "../composer/limitResetClient";
import { INTERFACE_LOCALE } from "../../lib/locale";
import { diagnosticErrorReference } from "../../utils/diagnosticNavigation";
import { useDocumentActivity } from "../../hooks/useDocumentPresence";
import { TooltipText } from "../TooltipText";
import { StatusAction, StatusItem } from "./StatusSurface";

const PENDING_POLL_MS = 30_000;
const RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 30_000];
const MAX_TIMER_MS = 2_147_483_647;
const MISSED_MESSAGE = "Inertia was closed or asleep at the reset, so nothing was sent.";
const loads = new WeakMap<LimitResetCommandRunner, Map<string, Promise<LimitResetResult>>>();

function load(run: LimitResetCommandRunner, conversationId: string): Promise<LimitResetResult> {
  let pending = loads.get(run);
  if (!pending) {
    pending = new Map();
    loads.set(run, pending);
  }
  const prior = pending.get(conversationId);
  if (prior) return prior;
  const request = run({ type: "conversation.limit-reset.get", payload: { conversationId } }).finally(() => {
    if (pending.get(conversationId) === request) pending.delete(conversationId);
  });
  pending.set(conversationId, request);
  return request;
}

function pendingPlan(result: LimitResetResult | null) {
  return result?.plan && ["waiting", "dispatching"].includes(result.plan.state) ? result.plan : null;
}

function refreshDelay(result: LimitResetResult, now: number): number | null {
  const plan = pendingPlan(result);
  const resetsAt = Date.parse(plan?.resetsAt ?? result.offer?.resetsAt ?? "");
  if (!Number.isFinite(resetsAt)) return null;
  const remaining = resetsAt - now;
  return remaining > 0 ? Math.min(remaining + 1_000, MAX_TIMER_MS) : PENDING_POLL_MS;
}

export function LimitResetStatus({ conversationId, latestTurnId, snoozedUntil, disabled, providerState, onCommand, onContinueElsewhere }: {
  conversationId: string;
  latestTurnId: string | null;
  snoozedUntil: string | null;
  disabled: boolean;
  providerState: string;
  onCommand: LimitResetCommandRunner;
  onContinueElsewhere?: () => void;
}): React.JSX.Element | null {
  const [result, setResult] = useState<LimitResetResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [misses, setMisses] = useState(0);
  const active = useDocumentActivity();
  const reasonId = useId();
  const generation = useRef(0);
  const revision = useRef(0);
  const loaded = useRef(false);
  useEffect(() => {
    generation.current += 1;
    loaded.current = false;
    setResult(null);
    setBusy(false);
    setError(null);
    setMisses(0);
  }, [conversationId, latestTurnId, onCommand]);
  const refresh = useCallback((): void => {
    const owner = generation.current;
    const requested = revision.current;
    void load(onCommand, conversationId).then((next) => {
      if (generation.current !== owner || revision.current !== requested) return;
      const empty = next.usageLimited && !next.offer && !next.plan;
      loaded.current = !empty;
      setResult(next);
      setMisses((current) => empty ? current + 1 : 0);
    }, () => {
      if (generation.current === owner) setMisses((current) => current + 1);
    });
  }, [conversationId, onCommand]);
  useEffect(() => {
    if (active && !disabled && !loaded.current) refresh();
  }, [active, disabled, refresh, latestTurnId, providerState]);
  useEffect(() => {
    if (!active || disabled || misses === 0 || misses > RETRY_DELAYS_MS.length) return;
    const timer = window.setTimeout(refresh, RETRY_DELAYS_MS[misses - 1]);
    return () => window.clearTimeout(timer);
  }, [active, disabled, misses, refresh]);
  useEffect(() => {
    if (!active || disabled || result?.conversationId !== conversationId) return;
    const delay = refreshDelay(result, Date.now());
    if (delay === null) return;
    const timer = window.setTimeout(refresh, delay);
    return () => window.clearTimeout(timer);
  }, [active, result, conversationId, disabled, refresh]);
  const mutate = async (command: LimitResetCommand): Promise<void> => {
    if (busy || disabled) return;
    const owner = generation.current;
    revision.current += 1;
    setBusy(true);
    setError(null);
    let reload = false;
    try {
      const next = await onCommand(command);
      if (generation.current !== owner) return;
      setResult((current) => command.type === "conversation.limit-reset.cancel"
        ? { ...next, offer: next.offer ?? current?.offer ?? null }
        : next);
    } catch (failure) {
      if (generation.current !== owner) return;
      setError(failure instanceof Error ? failure.message : "The reset action could not be updated.");
      reload = command.type !== "conversation.limit-reset.cancel";
    } finally {
      revision.current += 1;
      loads.get(onCommand)?.delete(conversationId);
      if (generation.current === owner) setBusy(false);
    }
    if (reload) refresh();
  };
  if (result?.conversationId !== conversationId) return null;
  const unavailable = disabled || busy;
  const id = `limit:${conversationId}`;
  const continueElsewhere = onContinueElsewhere && (
    <StatusAction emphasis={result.plan || result.offer ? "secondary" : "primary"} aria-disabled={unavailable || undefined} onClick={() => { if (!unavailable) onContinueElsewhere(); }}>
      Continue with another model
    </StatusAction>
  );
  const plan = result.plan && !["cancelled", "completed"].includes(result.plan.state)
    && (latestTurnId === null || result.plan.failedTurnId === latestTurnId) ? result.plan : null;
  const offer = result.offer;
  if (!plan && !offer) {
    return result.usageLimited
      ? (
        <StatusItem
          id={id}
          kind="limit"
          tone="attention"
          icon={<Clock size={16} />}
          title="Usage limit reached"
          actions={continueElsewhere || undefined}
          attributes={{ "data-limit-reset-state": "limited" }}
        />
      )
      : null;
  }
  const pending = plan?.state === "waiting" || plan?.state === "dispatching";
  const blocked = plan?.state === "blocked";
  const missed = plan?.state === "missed";
  const message = error ? diagnosticErrorReference(error).message : missed ? plan.error ?? MISSED_MESSAGE : plan?.error ?? null;
  const reason = !plan && offer && !offer.canResume ? offer.unavailableReason : null;
  const resetsAt = plan?.resetsAt ?? offer!.resetsAt;
  const snoozed = snoozedUntil !== null && Date.parse(snoozedUntil) >= Date.parse(resetsAt);
  const resetDate = new Date(resetsAt);
  const when = resetDate.toLocaleString(INTERFACE_LOCALE, {
    ...(resetDate.toDateString() === new Date().toDateString() ? {} : { month: "short", day: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
  const Icon = blocked || missed ? CircleAlert : Clock;
  const state = pending ? "scheduled" : blocked ? "blocked" : missed ? "missed" : "offer";
  const title = pending ? "Resume scheduled" : blocked ? "Resume needs attention" : missed ? "Resume missed" : "Usage limit reached";
  const schedule = (): void => {
    if (!offer?.canResume) return;
    void mutate({ type: "conversation.limit-reset.schedule",
      payload: { conversationId, id: crypto.randomUUID(), failedTurnId: offer.failedTurnId, resetsAt: offer.resetsAt } });
  };
  const snooze = (): void => {
    if (!offer || snoozed) return;
    void mutate({ type: "conversation.limit-reset.snooze", payload: { conversationId, failedTurnId: offer.failedTurnId, resetsAt: offer.resetsAt } });
  };
  const timing = `${pending ? "Resumes" : missed ? "Reset" : "Resets"} ${when}`;
  const resetTime = (
    <TooltipText tooltip={resetDate.toLocaleString(INTERFACE_LOCALE)}>
      <time dateTime={resetsAt}>{timing}</time>
    </TooltipText>
  );
  const note = reason && !error ? reason : null;
  const footer = pending ? null : continueElsewhere || null;
  return (
    <StatusItem
      id={id}
      kind="limit"
      tone={blocked || missed ? "danger" : "attention"}
      icon={<Icon size={16} />}
      title={title}
      detail={resetTime}
      announcement={[title, timing, message, note].filter(Boolean).join(". ")}
      busy={busy}
      defaultExpanded={Boolean(message || note)}
      expandOn={error}
      attributes={{ "data-limit-reset-state": state }}
      actions={(
        <>
          {missed && (
            <StatusAction
              emphasis="primary"
              aria-disabled={unavailable || undefined}
              onClick={() => void mutate({ type: "conversation.limit-reset.resume", payload: { conversationId, id: plan.id } })}
            >
              Resume now
            </StatusAction>
          )}
          {plan ? (
            <StatusAction
              aria-disabled={unavailable || undefined}
              onClick={() => void mutate({ type: "conversation.limit-reset.cancel", payload: { conversationId, id: plan.id } })}
            >
              Cancel resume
            </StatusAction>
          ) : offer && (
            <StatusAction
              emphasis="primary"
              aria-disabled={unavailable || !offer.canResume || undefined}
              aria-describedby={note ? reasonId : undefined}
              onClick={schedule}
            >
              Resume at reset
            </StatusAction>
          )}
          {offer && (
            <StatusAction emphasis="quiet" aria-disabled={unavailable || snoozed || undefined} onClick={snooze}>
              {snoozed ? "Snoozed until reset" : "Snooze until reset"}
            </StatusAction>
          )}
        </>
      )}
      footer={footer}
    >
      {message || note || footer ? (
        <>
          <p className="status-panel-text">{resetTime}</p>
          {message && <p className="status-panel-text" role={error ? "alert" : "status"}>{message}</p>}
          {note && <p className="status-panel-text" id={reasonId}>{note}</p>}
        </>
      ) : null}
    </StatusItem>
  );
}
