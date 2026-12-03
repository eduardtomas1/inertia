import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import type { ClientCommand, ServerEvent } from "../../shared/contracts";
import {
  diagnosticContextSchema,
  type DiagnosticContext,
  type DiagnosticMetadata,
} from "../../shared/application-diagnostics";
import type { IncidentObservation } from "../../node/application-incidents";
import { createIncidentReporter, type IncidentSink } from "../../node/application-incidents";
import { sendRuntimeEvent } from "../runtime-protocol";
import { SerializedRuntimeEvent } from "../serialized-runtime-event";
import type { StreamingTrace } from "./test-streaming-trace";

interface Operation {
  requestId: string;
  context: DiagnosticContext;
  code: "command.failed" | "git.command-failed" | "terminal.command-failed";
  incidentId: string;
  reported: boolean;
  plain: boolean;
  metadata: DiagnosticMetadata;
  settled: boolean;
  turnId?: string;
}

/**
 * The exit status a failed Git process reported, when the thrown error is the
 * Git subsystem's own error type. Read structurally so this module needs no
 * Git import; messages and stderr stay out of the incident.
 */
function failureExitCode(error: unknown): number | null {
  if (!(error instanceof Error) || error.name !== "GitError" || !("exitCode" in error)) return null;
  const exitCode = error.exitCode;
  return typeof exitCode === "number" && Number.isInteger(exitCode)
    && exitCode >= -255 && exitCode <= 255 ? exitCode : null;
}

/**
 * One identity per (runtime generation, incident code, command type, project,
 * conversation, provider). Repeated identical failures then aggregate into one
 * record with an occurrence count instead of one indistinguishable row each,
 * and the request.error a user sees still names the record by that id.
 */
export function stableCommandIncidentId(
  generation: string | null,
  code: Operation["code"],
  commandType: string,
  context: DiagnosticContext,
): string {
  const digest = createHash("sha256").update(JSON.stringify([
    generation, code, commandType,
    context.projectId ?? null, context.conversationId ?? null, context.providerId ?? null,
  ])).digest("hex");
  // RFC 4122 layout so the diagnostics schema's uuid check accepts it.
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}`
    + `-${(0x8 | (Number.parseInt(digest[16]!, 16) & 0x3)).toString(16)}${digest.slice(17, 20)}`
    + `-${digest.slice(20, 32)}`;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return value !== null && (typeof value === "object" || typeof value === "function")
    && typeof (value as { then?: unknown }).then === "function";
}

/** Scoped to the original validated request; no mutable UI selection or payload is retained. */
export class CommandIncidents {
  private readonly operations = new AsyncLocalStorage<Operation>();
  constructor(
    private readonly sink: (observation: IncidentObservation) => unknown,
    private readonly generation: string | null = null,
    private readonly userCorrectable: (error: unknown) => boolean = () => false,
  ) {}

  readonly report = (observation: IncidentObservation): unknown => {
    const operation = this.current();
    // A terminal failure can also propagate as request.error. Preserve one
    // incident, with the turn's authoritative context and its original request.
    if (operation && observation.context?.turnId && observation.outcome === "failed") {
      if (operation.turnId !== undefined && operation.turnId !== observation.context.turnId) return this.sink(observation);
      if (operation.reported) return operation.incidentId;
      operation.reported = true;
      operation.turnId = observation.context.turnId;
      operation.incidentId = observation.id ?? operation.incidentId;
      return this.sink({ ...observation, id: operation.incidentId,
        correlationId: operation.requestId,
        context: { ...observation.context, requestId: operation.requestId } });
    }
    // A failure the command itself reports (a Git subsystem observation) is
    // the same user-visible operation as the request.error that follows it.
    if (operation && !observation.id && observation.code === operation.code) {
      if (operation.reported) return operation.incidentId;
      operation.reported = true;
      return this.sink({ ...observation, id: operation.incidentId,
        correlationId: operation.requestId,
        context: { ...operation.context, ...observation.context } });
    }
    return this.sink(observation);
  };

  static fromSink(
    sink: IncidentSink | undefined,
    generation: string | null,
    userCorrectable?: (error: unknown) => boolean,
  ): CommandIncidents {
    return new CommandIncidents(createIncidentReporter(sink, generation), generation, userCorrectable);
  }

  sender(trace: StreamingTrace): typeof sendRuntimeEvent {
    return (socket, event, onSent) => {
      const value = event instanceof SerializedRuntimeEvent ? event.event : event;
      const streaming = value.type === "runtime.event" && value.event.type === "agent.text";
      if (streaming) trace.mark("runtime-event-serialized");
      if (streaming) trace.mark("runtime-websocket-send-started");
      const observed = this.observe(value);
      sendRuntimeEvent(socket, observed === value ? event : observed, onSent);
      if (streaming) trace.mark("runtime-websocket-send-accepted");
    };
  }

  private current(): Operation | undefined {
    const operation = this.operations.getStore();
    return operation && !operation.settled ? operation : undefined;
  }

  run<T>(command: ClientCommand, execute: () => T): T {
    // A command dispatched while another is being observed belongs to that
    // outer operation: one user-visible failure, one incident.
    if (this.current()) return execute();
    // The request id is kept for correlation but excluded from the incident
    // identity, so repeats of one failing operation aggregate.
    const context: DiagnosticContext = { requestId: command.requestId };
    const commandType = diagnosticContextSchema.shape.commandType.safeParse(command.type);
    if (commandType.success && commandType.data) context.commandType = commandType.data;
    const payload = "payload" in command && command.payload && typeof command.payload === "object"
      ? command.payload : {};
    for (const key of ["projectId", "conversationId", "turnId", "providerId"] as const) {
      if (key in payload) {
        const field = diagnosticContextSchema.shape[key].safeParse((payload as Record<string, unknown>)[key]);
        if (field.success && field.data) Object.assign(context, { [key]: field.data });
      }
    }
    const code = command.type.startsWith("git.") ? "git.command-failed"
      : command.type.startsWith("terminal.") ? "terminal.command-failed" : "command.failed";
    const operation: Operation = { requestId: command.requestId, context, code,
      incidentId: stableCommandIncidentId(this.generation, code, command.type, context),
      reported: false, plain: false, metadata: {}, settled: false,
    };
    const settle = (): void => { operation.settled = true; };
    return this.operations.run(operation, () => {
      let result: T;
      try {
        result = execute();
      } catch (error) {
        settle();
        throw error;
      }
      if (isPromiseLike(result)) Promise.resolve(result).then(settle, settle);
      else settle();
      return result;
    });
  }

  /** Records what the failure itself established (a Git exit status) for the incident. */
  readonly noteFailure = (command: ClientCommand, error: unknown): void => {
    const operation = this.operations.getStore();
    if (!operation || operation.requestId !== command.requestId) return;
    if (this.userCorrectable(error)) {
      operation.plain = true;
      return;
    }
    const exitCode = failureExitCode(error);
    if (exitCode !== null) operation.metadata = { ...operation.metadata, exitCode };
  };

  observe(event: ServerEvent): ServerEvent {
    if (event.type !== "request.error") return event;
    const operation = this.operations.getStore();
    if (!operation || operation.requestId !== event.requestId) return event;
    if (operation.plain) return event;
    if (!operation.reported) {
      operation.reported = true;
      this.report({ id: operation.incidentId, correlationId: operation.requestId,
        code: operation.code, outcome: "unknown", context: operation.context,
        metadata: operation.metadata });
    }
    return { ...event, diagnosticId: operation.incidentId };
  }
}
