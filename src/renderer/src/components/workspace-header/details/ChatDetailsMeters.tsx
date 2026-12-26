import { useRef, type CSSProperties } from "react";
import { CalendarDays, Clock, Gauge } from "lucide-react";

import { useQuotaNow } from "../../../hooks/useQuotaNow";
import { chatDetailsMetersModel } from "../../../utils/chatDetailsMeters";
import { HintButton } from "../../HintButton";
import type { ChatDetailsUsage } from "./chatDetailsTypes";

const CONTEXT_METER_ID = "context";

export function ChatDetailsMeters({ usage }: { usage: ChatDetailsUsage | null | undefined }): React.JSX.Element | null {
  const summary = usage?.summary ?? null;
  const [now] = useQuotaNow(summary?.quota.limits ?? [], summary?.quota.source === "selected-route");
  const model = chatDetailsMetersModel(summary, now);
  const meterIds = model ? [...model.limits.map(({ id }) => id), ...(model.context ? [CONTEXT_METER_ID] : [])] : [];
  const initialMeterIds = useRef<ReadonlySet<string> | null>(null);
  initialMeterIds.current ??= new Set(meterIds);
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
        <HintButton
          type="button"
          className="chat-details-row chat-details-meter"
          aria-label={model.context.accessibleLabel}
          hint={model.context.stale ? "From the previous turn" : undefined}
          data-chat-details-meter="context"
          data-low={model.context.low || undefined}
          data-stale={model.context.stale || undefined}
          data-arrived={arrived(CONTEXT_METER_ID)}
          onClick={usage.onOpen}
        >
          <Gauge size={16} className="chat-details-row-icon" aria-hidden="true" />
          <span className="chat-details-row-label">Context</span>
          <span className="chat-details-meter-bar" aria-hidden="true">
            <i style={{ "--meter-value": `${model.context.usedPercent}%` } as CSSProperties} />
          </span>
          <span className="chat-details-meter-value" aria-hidden="true">{model.context.usedPercent}% used</span>
        </HintButton>
      )}
    </section>
  );
}
