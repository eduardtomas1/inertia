import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DiagnosticsSettings } from "../../src/renderer/src/components/DiagnosticsSettings";
import type { IssueReportSeed } from "../../src/renderer/src/components/incidentReportSeed";
import { IssueReportSettings } from "../../src/renderer/src/components/IssueReportSettings";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import {
  diagnosticDefinition,
  type DiagnosticPage,
  type DiagnosticRecord,
} from "../../src/shared/application-diagnostics";
import type { Conversation, Project, ProviderInfo, ServerEvent } from "../../src/shared/contracts";
import type { IssueReport } from "../../src/shared/issue-report";

const projectId = "22222222-2222-4222-8222-222222222222";
const conversationId = "33333333-3333-4333-8333-333333333333";
const reportId = "11111111-1111-4111-8111-111111111111";
const providers = [{ id: "claude", label: "Claude" }, { id: "codex", label: "Codex" }] as ProviderInfo[];
const project = { id: projectId, name: "Secret client project" } as Project;
const conversation = { id: conversationId, title: "Private chat title" } as Conversation;
const title = diagnosticDefinition("git.command-failed").title;

function incident(): DiagnosticRecord {
  const definition = diagnosticDefinition("git.command-failed");
  return {
    schemaVersion: 1, id: "44444444-4444-4444-8444-444444444444", correlationId: "55555555-5555-4555-8555-555555555555",
    code: "git.command-failed", severity: definition.severity, subsystem: definition.subsystem, operation: definition.operation,
    at: "2026-12-10T11:58:00.000Z", firstAt: "2026-12-10T11:40:00.000Z", outcome: "unknown", runtimeGeneration: null,
    occurrences: 2, context: { projectId, conversationId, providerId: "codex" }, metadata: { exitCode: 128 },
  };
}

function page(records: DiagnosticRecord[]): DiagnosticPage {
  return {
    records, events: [], capture: true, since: null, total: records.length, nextOffset: null,
    persistence: "available", runtime: "ready", dropped: 0, revision: 1, currentIncidentIds: [],
    facets: { projectIds: [projectId], providerIds: ["codex"] },
  };
}

function reporter(initial: IssueReport | null = null) {
  let report = initial;
  const request = vi.fn(async (command: CommandWithoutId): Promise<ServerEvent> => {
    if (command.type === "support.report.prepare") {
      report = {
        id: reportId, revision: 0, status: "preview", ...command.payload,
        title: command.payload.description.split("\n")[0]!, body: `## What happened\n\n${command.payload.description}`,
        notice: "", issueUrl: null,
      };
    }
    return { type: "request.result", requestId: crypto.randomUUID(), result: { kind: "support.report", report, ...(command.type === "support.report.github" ? { github: "ready" as const } : {}) } };
  });
  return request;
}

/** Mirrors Settings → Help: the reporter and the diagnostics list share one page. */
function HelpPage({ request }: { request: ReturnType<typeof reporter> }): React.JSX.Element {
  const [seed, setSeed] = useState<IssueReportSeed | null>(null);
  return <>
    <IssueReportSettings providers={providers} disabled={false} request={request} seed={seed} />
    <DiagnosticsSettings projects={[project]} conversations={[conversation]} providers={providers}
      appUpdateStatus={null} onRevealRuntimeLogs={async () => ""}
      onCopyRuntimeDiagnosticReport={async () => ({ copied: true, eventCount: 1 })} onReportIncident={setSeed} />
  </>;
}

const commands = (request: ReturnType<typeof reporter>, type: string) =>
  request.mock.calls.map(([command]) => command).filter((command) => command.type === type);

async function openIncident(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(title, "u") }));
  return screen.getByRole("button", { name: "Report this incident" });
}

beforeEach(() => {
  Object.defineProperty(window, "inertia", { configurable: true, value: {
    queryDiagnostics: vi.fn(async () => page([incident()])),
    copyDiagnostics: vi.fn(), exportDiagnostics: vi.fn(), setDiagnosticsCapture: vi.fn(), clearDiagnostics: vi.fn(),
    getAppHealth: vi.fn(async () => null), onDiagnosticsChanged: () => () => undefined,
    copyText: vi.fn(async () => true), openExternal: vi.fn(async () => undefined),
  } });
});
afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  Reflect.deleteProperty(window, "inertia");
});

describe("Report this incident", () => {
  it("starts the reporter from the incident, moves focus to the editable description and still requires review", async () => {
    const request = reporter();
    render(<HelpPage request={request} />);
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "support.report.github" }));
    fireEvent.click(await openIncident());

    const description = screen.getByLabelText("What happened");
    await waitFor(() => expect(description).toHaveFocus());
    const value = (description as HTMLTextAreaElement).value;
    expect(value.split("\n")[0]).toBe(`Diagnostics incident: ${title}`);
    expect(value).toContain("- Exit code: 128");
    expect(value).toContain("Redacted incident record:");
    for (const secret of [projectId, conversationId, "Secret client project", "Private chat title"]) {
      expect(value).not.toContain(secret);
    }
    expect(screen.getByLabelText("Provider")).toHaveDisplayValue("Codex");
    expect(screen.getByText("Incident details added. Edit them, then preview the issue.")).toHaveAttribute("role", "status");
    // Nothing is prepared or sent until the user asks for the preview, and every field stays editable.
    expect(commands(request, "support.report.prepare")).toHaveLength(0);
    fireEvent.change(description, { target: { value: `I deleted a chat.\n\n${value}` } });
    fireEvent.change(screen.getByLabelText("Provider"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview issue" }));
    await waitFor(() => expect(screen.getByLabelText("Title")).toHaveFocus());
    expect(commands(request, "support.report.prepare")).toEqual([{ type: "support.report.prepare", payload: {
      description: `I deleted a chat.\n\n${value}`, steps: "", providerId: null, attachDiagnostics: true,
    } }]);
    expect(commands(request, "support.report.submit")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Create on GitHub" })).toBeVisible();
  });

  it("asks before replacing an unsent draft and keeps it unless the user agrees", async () => {
    const request = reporter();
    render(<HelpPage request={request} />);
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "support.report.github" }));
    fireEvent.change(screen.getByLabelText("What happened"), { target: { value: "My own unsent description." } });
    const report = await openIncident();
    fireEvent.click(report);

    const confirm = await screen.findByRole("group", { name: "Replace your draft with this incident?" });
    await waitFor(() => expect(confirm).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Preview issue" })).toBeNull();
    fireEvent.click(within(confirm).getByRole("button", { name: "Keep my draft" }));
    await waitFor(() => expect(screen.getByLabelText("What happened")).toHaveFocus());
    expect(screen.getByLabelText("What happened")).toHaveValue("My own unsent description.");
    expect(screen.queryByRole("group", { name: "Replace your draft with this incident?" })).toBeNull();

    fireEvent.click(report);
    fireEvent.click(within(await screen.findByRole("group", { name: "Replace your draft with this incident?" }))
      .getByRole("button", { name: "Replace draft" }));
    await waitFor(() => expect(screen.getByLabelText("What happened")).toHaveFocus());
    expect((screen.getByLabelText("What happened") as HTMLTextAreaElement).value).toMatch(/^Diagnostics incident: /u);
  });

  it("reports the same incident again without asking until the user edits it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-10T12:00:00.000Z"));
      const request = reporter();
      render(<HelpPage request={request} />);
      await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "support.report.github" }));
      const report = await openIncident();
      fireEvent.click(report);
      const description = screen.getByLabelText("What happened") as HTMLTextAreaElement;
      await waitFor(() => expect(description).toHaveFocus());
      const first = description.value;

      // A later press stamps a new export time; the untouched incident text is not a draft to protect.
      vi.setSystemTime(new Date("2026-12-10T12:05:00.000Z"));
      report.focus();
      fireEvent.click(report);
      await waitFor(() => expect(description).toHaveFocus());
      expect(description.value).not.toBe(first);
      expect(description.value).toContain("2026-12-10T12:05:00.000Z");
      expect(screen.queryByRole("group", { name: "Replace your draft with this incident?" })).toBeNull();

      fireEvent.change(description, { target: { value: `It happened after a rebase.\n\n${description.value}` } });
      vi.setSystemTime(new Date("2026-12-10T12:10:00.000Z"));
      fireEvent.click(report);
      expect(await screen.findByRole("group", { name: "Replace your draft with this incident?" })).toBeInTheDocument();
      expect(description.value).toMatch(/^It happened after a rebase\./u);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never replaces a pending GitHub publication", async () => {
    const pending: IssueReport = {
      id: reportId, revision: 2, status: "uncertain", description: "Earlier report text.", steps: "", providerId: null,
      attachDiagnostics: true, title: "Earlier report", body: "## What happened\n\nEarlier report text.",
      notice: "GitHub may still have received the issue.", issueUrl: null,
    };
    const request = reporter(pending);
    render(<HelpPage request={request} />);
    await screen.findByRole("button", { name: "Check submission" });
    fireEvent.click(await openIncident());
    await waitFor(() => expect(screen.getByRole("button", { name: "Check submission" })).toHaveFocus());
    expect(screen.getByText("Check the pending GitHub submission before reporting this incident.")).toBeVisible();
    expect(screen.getByLabelText("Title")).toHaveValue("Earlier report");
    expect(screen.queryByLabelText("What happened")).toBeNull();
    expect(commands(request, "support.report.prepare")).toHaveLength(0);
  });

  it("offers the action only where the reporter is available", async () => {
    render(<DiagnosticsSettings projects={[project]} conversations={[conversation]} providers={providers}
      appUpdateStatus={null} onRevealRuntimeLogs={async () => ""}
      onCopyRuntimeDiagnosticReport={async () => ({ copied: true, eventCount: 1 })} />);
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(title, "u") }));
    expect(screen.getByRole("button", { name: "Copy incident" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Report this incident" })).toBeNull();
  });
});
