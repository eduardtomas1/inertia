import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import type { ClientCommand } from "../../src/shared/contracts";
import type { IncidentObservation } from "../../src/node/application-incidents";
import { CommandIncidents, stableCommandIncidentId } from "../../src/server/runtime/command-incidents";

const projectId = "11111111-1111-4111-8111-111111111111";
const generation = "22222222-2222-4222-8222-222222222222:3";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function command(type: string, payload: Record<string, unknown> = { projectId }): ClientCommand {
  return { requestId: randomUUID(), type, payload } as unknown as ClientCommand;
}

function requestError(command: ClientCommand) {
  return { type: "request.error" as const, requestId: command.requestId, message: "Failed." };
}

describe("command incidents", () => {
  it("gives repeated failures of one operation the same identity so they aggregate", () => {
    const sink = vi.fn<(observation: IncidentObservation) => unknown>();
    const incidents = new CommandIncidents(sink, generation);
    const first = command("git.status");
    const second = command("git.status");
    const diagnosticIds = [first, second].map((entry) =>
      incidents.run(entry, () => incidents.observe(requestError(entry))))
      .map((event) => (event as { diagnosticId?: string }).diagnosticId);
    expect(diagnosticIds[0]).toMatch(uuid);
    expect(diagnosticIds[1]).toBe(diagnosticIds[0]);
    expect(sink).toHaveBeenCalledTimes(2);
    // Each occurrence still names its own request; the identity is shared.
    expect(sink.mock.calls.map(([observation]) => observation)).toEqual([
      expect.objectContaining({ id: diagnosticIds[0], correlationId: first.requestId,
        code: "git.command-failed", outcome: "unknown", context: { commandType: "git.status", projectId, requestId: first.requestId } }),
      expect.objectContaining({ id: diagnosticIds[0], correlationId: second.requestId,
        context: { commandType: "git.status", projectId, requestId: second.requestId } }),
    ]);
    // A different project, command or generation is a different incident.
    expect(stableCommandIncidentId(generation, "git.command-failed", "git.status", { projectId: randomUUID() }))
      .not.toBe(diagnosticIds[0]);
    expect(stableCommandIncidentId(generation, "git.command-failed", "git.commit", { projectId }))
      .not.toBe(diagnosticIds[0]);
    expect(stableCommandIncidentId(null, "git.command-failed", "git.status", { projectId }))
      .not.toBe(diagnosticIds[0]);
  });

  it("records the command type in the validated incident context, and nothing from the payload", () => {
    const incidents: Array<Parameters<NonNullable<Parameters<typeof CommandIncidents.fromSink>[0]>>[0]> = [];
    const commandIncidents = CommandIncidents.fromSink((incident) => { incidents.push(incident); }, generation);
    const conversationId = "33333333-3333-4333-8333-333333333333";
    const failed = command("message.queue.get", { conversationId, note: "PRIVATE payload text", projectId });
    commandIncidents.run(failed, () => commandIncidents.observe(requestError(failed)));
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({ code: "command.failed",
      context: { commandType: "message.queue.get", conversationId, projectId, requestId: failed.requestId } });
    expect(JSON.stringify(incidents)).not.toContain("PRIVATE");
  });

  it("collapses a subsystem report and the request error of one operation into one incident", () => {
    const sink = vi.fn<(observation: IncidentObservation) => unknown>();
    const incidents = new CommandIncidents(sink, generation);
    const outer = command("git.pull");
    incidents.run(outer, () => {
      // The Git subsystem reports its own failure while the command runs...
      incidents.report({ code: "git.command-failed", outcome: "unknown", context: { projectId } });
      // ...and a nested command dispatched inside it is the same operation.
      incidents.run(command("git.status"), () => incidents.observe(requestError(command("git.status"))));
      return incidents.observe(requestError(outer));
    });
    expect(sink).toHaveBeenCalledTimes(1);
    expect(sink.mock.calls[0]![0]).toMatchObject({
      code: "git.command-failed", outcome: "unknown", correlationId: outer.requestId,
      context: { projectId, requestId: outer.requestId },
    });
  });

  it("records the Git exit status a failed operation established, and nothing else from the error", () => {
    const sink = vi.fn<(observation: IncidentObservation) => unknown>();
    const incidents = new CommandIncidents(sink, generation);
    const gitError = Object.assign(new Error("fatal: not a git repository (private path)"), {
      name: "GitError", code: "not-repository", exitCode: 128,
    });
    const failed = command("git.status");
    incidents.run(failed, () => {
      incidents.noteFailure(failed, gitError);
      return incidents.observe(requestError(failed));
    });
    expect(sink.mock.calls[0]![0]).toMatchObject({ code: "git.command-failed", metadata: { exitCode: 128 } });
    expect(JSON.stringify(sink.mock.calls[0]![0])).not.toContain("private path");

    // A wrapper that keeps the Git failure as its cause (checkpoint errors) still records it.
    const wrapped = command("git.status");
    incidents.run(wrapped, () => {
      incidents.noteFailure(wrapped, new Error("Git could not create the checkpoint.", { cause: gitError }));
      return incidents.observe(requestError(wrapped));
    });
    expect(sink.mock.calls.at(-1)![0].metadata).toEqual({ exitCode: 128 });

    // A signalled process, an out-of-range status, another request's error or
    // a non-Git error leaves the metadata empty.
    for (const error of [
      Object.assign(new Error("x"), { name: "GitError", code: "timeout", exitCode: null }),
      Object.assign(new Error("x"), { name: "GitError", code: "operation-failed", exitCode: 4_096 }),
      Object.assign(new Error("x"), { exitCode: 1 }),
    ]) {
      const other = command("git.status");
      incidents.run(other, () => {
        incidents.noteFailure(other, error);
        return incidents.observe(requestError(other));
      });
      expect(sink.mock.calls.at(-1)![0].metadata).toEqual({});
    }
    const stranger = command("git.status");
    incidents.run(stranger, () => {
      incidents.noteFailure(command("git.status"), gitError);
      return incidents.observe(requestError(stranger));
    });
    expect(sink.mock.calls.at(-1)![0].metadata).toEqual({});
  });

  it("leaves observations outside an operation and unrelated codes untouched", () => {
    const sink = vi.fn<(observation: IncidentObservation) => unknown>();
    const incidents = new CommandIncidents(sink, generation);
    incidents.report({ code: "git.command-failed", outcome: "unknown", context: { projectId } });
    expect(sink.mock.calls[0]![0]).toEqual({ code: "git.command-failed", outcome: "unknown", context: { projectId } });
    incidents.run(command("settings.update", {}), () => {
      incidents.report({ code: "git.command-failed", outcome: "unknown", context: { projectId } });
    });
    expect(sink).toHaveBeenCalledTimes(2);
    expect(sink.mock.calls[1]![0]).toEqual({ code: "git.command-failed", outcome: "unknown", context: { projectId } });
  });

  it("reports each delegated child's turn failure on its own once the command that started them has settled", async () => {
    const sink = vi.fn<(observation: IncidentObservation) => unknown>();
    const incidents = new CommandIncidents(sink, generation);
    const conversationId = randomUUID();
    const send = command("message.send", { conversationId, content: "Delegate", attachments: [] });
    let releaseChildren!: () => void;
    const childrenSettle = new Promise<void>((resolve) => { releaseChildren = resolve; });
    const [firstChild, secondChild] = [randomUUID(), randomUUID()];
    let nested: unknown;
    let children!: Promise<void>;
    await incidents.run(send, async () => {
      await Promise.resolve();
      children = childrenSettle.then(() => {
        for (const turnId of [firstChild, secondChild]) {
          incidents.report({ code: "turn.failed", outcome: "failed", correlationId: turnId,
            context: { conversationId: randomUUID(), turnId } });
        }
        const wake = command("message.send", { conversationId, content: "Wake", attachments: [] });
        nested = incidents.run(wake, () => incidents.observe(requestError(wake)));
      });
    });
    await Promise.resolve();
    releaseChildren();
    await children;
    expect(sink).toHaveBeenCalledTimes(3);
    expect(sink.mock.calls.slice(0, 2).map(([observation]) => observation)).toEqual([
      expect.objectContaining({ code: "turn.failed", correlationId: firstChild, context: expect.objectContaining({ turnId: firstChild }) }),
      expect.objectContaining({ code: "turn.failed", correlationId: secondChild, context: expect.objectContaining({ turnId: secondChild }) }),
    ]);
    expect(sink.mock.calls.slice(0, 2).every(([observation]) => observation.context?.requestId === undefined)).toBe(true);
    expect(sink.mock.calls[2]![0]).toMatchObject({ code: "command.failed", context: { commandType: "message.send" } });
    expect((nested as { diagnosticId?: string }).diagnosticId).toBe(sink.mock.calls[2]![0].id);
  });

  it("joins only the first failed turn to a command in flight and reports another turn's failure on its own", async () => {
    const sink = vi.fn<(observation: IncidentObservation) => unknown>();
    const incidents = new CommandIncidents(sink, generation);
    const send = command("message.send", { conversationId: randomUUID(), content: "Run", attachments: [] });
    const [own, other] = [randomUUID(), randomUUID()];
    const result = await incidents.run(send, async () => {
      await Promise.resolve();
      incidents.report({ code: "turn.failed", outcome: "failed", correlationId: own, context: { turnId: own } });
      incidents.report({ code: "turn.failed", outcome: "failed", correlationId: own, context: { turnId: own } });
      incidents.report({ code: "turn.failed", outcome: "failed", correlationId: other, context: { turnId: other } });
      return incidents.observe(requestError(send));
    });
    expect(sink).toHaveBeenCalledTimes(2);
    expect(sink.mock.calls[0]![0]).toMatchObject({ correlationId: send.requestId, context: { turnId: own, requestId: send.requestId } });
    expect(sink.mock.calls[1]![0]).toEqual({ code: "turn.failed", outcome: "failed", correlationId: other, context: { turnId: other } });
    expect(result).toMatchObject({ diagnosticId: sink.mock.calls[0]![0].id });
  });
});
