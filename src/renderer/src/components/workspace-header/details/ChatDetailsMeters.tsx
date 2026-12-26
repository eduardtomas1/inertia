import { useEffect, useRef, useState, type CSSProperties } from "react";
import { CalendarDays, Clock, Gauge, Minimize2 } from "lucide-react";

import { useQuotaNow } from "../../../hooks/useQuotaNow";
import { chatDetailsMetersModel } from "../../../utils/chatDetailsMeters";
import type { ContextCompactionControl } from "../../../utils/contextCompactionControl";
import { HintButton } from "../../HintButton";
import { LoadingMark } from "../../ui";
import type { ChatDetailsUsage } from "./chatDetailsTypes";

const CONTEXT_METER_ID = "context";
const COMPACT_HINT = "Summarize this chat's history to free up context";

interface CompactionOutcome {
  failed: boolean;
  message: string;
}

function CompactContextButton({ control, onOutcome }: {
  control: ContextCompactionControl;
  onOutcome: (outcome: CompactionOutcome | null) => void;
}): React.JSX.Element {
  const [pending, setPending] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const compacting = pending || control.state === "compacting";
  const unavailable = compacting || control.state === "blocked";
  const compact = (): void => {
    if (unavailable) return;
    setPending(true);
    onOutcome(null);
    void control.run().then(
      ({ message }) => ({ failed: false, message }),
      (error: unknown) => ({ failed: true, message: error instanceof Error ? error.message : "Context compaction failed." }),
    ).then((outcome) => {
      if (!mounted.current) return;
      setPending(false);
      onOutcome(outcome);
    });
  };
  return (
    <HintButton
      type="button"
      className="icon-button chat-details-row-action"
      aria-label={compacting ? "Compacting context" : "Compact context"}
      aria-disabled={unavailable || undefined}
      aria-busy={compacting || undefined}
      hint={compacting ? "Compacting context…" : control.reason ?? COMPACT_HINT}
      data-chat-details-compact={compacting ? "compacting" : control.state}
      onClick={compact}
    >
      {compacting ? <LoadingMark size={16} aria-hidden /> : <Minimize2 size={16} aria-hidden="true" />}
    </HintButton>
  );
}

export function ChatDetailsMeters({ usage }: { usage: ChatDetailsUsage | null | undefined }): React.JSX.Element | null {
  const summary = usage?.summary ?? null;
  const [now] = useQuotaNow(summary?.quota.limits ?? [], summary?.quota.source === "selected-route");
  const model = chatDetailsMetersModel(summary, now);
  const meterIds = model ? [...model.limits.map(({ id }) => id), ...(model.context ? [CONTEXT_METER_ID] : [])] : [];
  const initialMeterIds = useRef<ReadonlySet<string> | null>(null);
  initialMeterIds.current ??= new Set(meterIds);
  const [outcome, setOutcome] = useState<CompactionOutcome | null>(null);
  if (!model || !usage) return null;
  const arrived = (id: string): true | undefined => initialMeterIds.current?.has(id) ? undefined : true;
  return (
    <section className="chat-details-section chat-details-meters" aria-label={`Usage · ${model.providerLabel}`}>
      {model.limits.map((limit) => {
        const Icon = limit.span === "days" ? CalendarDays : Clock;
        return (
          <HintButton
            key={limit.id}
            type="button"
            className="chat-details-row chat-details-meter"
            aria-label={limit.accessibleLabel}
            hint={limit.hint}
            data-chat-details-meter="limit"
            data-low={limit.low || undefined}
            data-reset-due={limit.resetDue || undefined}
            data-arrived={arrived(limit.id)}
            onClick={usage.onOpen}
          >
            <Icon size={16} className="chat-details-row-icon" aria-hidden="true" />
            <span className="chat-details-row-label">{limit.title}</span>
            <span className="chat-details-meter-value" aria-hidden="true">
              {limit.resetDue ? "Reset" : <><b>{limit.remainingPercent}%</b> left</>}
            </span>
          </HintButton>
        );
      })}
      {model.context && (
        <div className="chat-details-row-group" data-arrived={arrived(CONTEXT_METER_ID)}>
          <HintButton
            type="button"
            className="chat-details-row chat-details-meter"
            aria-label={model.context.accessibleLabel}
            hint={model.context.stale ? "From the previous turn" : undefined}
            data-chat-details-meter="context"
            data-low={model.context.low || undefined}
            data-stale={model.context.stale || undefined}
            onClick={usage.onOpen}
          >
            <Gauge size={16} className="chat-details-row-icon" aria-hidden="true" />
            <span className="chat-details-row-label">Context</span>
            <span className="chat-details-meter-bar" aria-hidden="true">
              <i style={{ "--meter-value": `${model.context.remainingPercent}%` } as CSSProperties} />
            </span>
            <span className="chat-details-meter-value" aria-hidden="true"><b>{model.context.remainingPercent}%</b> left</span>
          </HintButton>
          {usage.compaction && <CompactContextButton control={usage.compaction} onOutcome={setOutcome} />}
        </div>
      )}
      {outcome && (
        <p className="chat-details-meter-note" role={outcome.failed ? "alert" : "status"} data-failed={outcome.failed || undefined}>
          {outcome.message}
        </p>
      )}
    </section>
  );
}
