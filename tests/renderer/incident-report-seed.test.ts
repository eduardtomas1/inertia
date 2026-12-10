import { describe, expect, it } from "vitest";

import { incidentReportSeed } from "../../src/renderer/src/components/incidentReportSeed";
import {
  diagnosticDefinition,
  diagnosticRecordSchema,
  type DiagnosticCode,
  type DiagnosticRecord,
} from "../../src/shared/application-diagnostics";
import { DIAGNOSTIC_EXPORT_PRIVACY } from "../../src/shared/diagnostic-export";
import { issueReportInputSchema, REPORT_TEXT_LIMIT } from "../../src/shared/issue-report";
import { scrubReportText } from "../../src/shared/issue-report-scrub";

const projectId = "22222222-2222-4222-8222-222222222222";
const conversationId = "33333333-3333-4333-8333-333333333333";
const turnId = "44444444-4444-4444-8444-444444444444";
const requestId = "55555555-5555-4555-8555-555555555555";
const generatedAt = "2026-12-10T12:00:00.000Z";

function record(overrides: Partial<DiagnosticRecord> = {}): DiagnosticRecord {
  const code: DiagnosticCode = overrides.code ?? "git.command-failed";
  const definition = diagnosticDefinition(code);
  return diagnosticRecordSchema.parse({
    schemaVersion: 1,
    id: "11111111-1111-4111-8111-111111111111",
    correlationId: requestId,
    code,
    at: "2026-12-10T11:58:00.000Z",
    firstAt: "2026-12-10T11:40:00.000Z",
    runtimeGeneration: `${"66666666-6666-4666-8666-666666666666"}:3`,
    outcome: "unknown",
    severity: definition.severity,
    subsystem: definition.subsystem,
    operation: definition.operation,
    occurrences: 3,
    context: { projectId, conversationId, turnId, requestId, providerId: "codex", commandType: "conversation.delete" },
    metadata: { exitCode: 128 },
    ...overrides,
  });
}

function evidence(description: string): Record<string, unknown> {
  const match = /Redacted incident record:\n```json\n([\s\S]+)\n```$/u.exec(description);
  if (!match) throw new Error("The seed has no incident record.");
  return JSON.parse(match[1]!) as Record<string, unknown>;
}

describe("incidentReportSeed", () => {
  it("summarizes the incident from its catalog entry and bounded fields", () => {
    const seed = incidentReportSeed(record(), { persistence: "available", generatedAt });
    const definition = diagnosticDefinition("git.command-failed");
    expect(seed.providerId).toBe("codex");
    expect(seed.description.split("\n")[0]).toBe(`Diagnostics incident: ${definition.title}`);
    for (const line of [
      "What I was doing when this happened:",
      `- Cause: ${definition.cause}`,
      `- Suggested next step: ${definition.nextStep}`,
      "- Code: git.command-failed",
      "- Subsystem: git · Operation: command",
      "- Severity: error · Outcome: unknown",
      "- Occurrences: 3",
      "- First observed: 2026-12-10T11:40:00.000Z · Last observed: 2026-12-10T11:58:00.000Z",
      "- Exit code: 128",
    ]) {
      expect(seed.description.split("\n")).toContain(line);
    }
    expect(seed.description).not.toContain("HTTP status");
  });

  it("attaches the same allowlisted record Copy incident exports, without context identifiers", () => {
    const seed = incidentReportSeed(record(), { persistence: "unavailable", generatedAt });
    expect(evidence(seed.description)).toEqual({
      schemaVersion: 1,
      generatedAt,
      privacy: DIAGNOSTIC_EXPORT_PRIVACY,
      persistence: "unavailable",
      records: [{
        schemaVersion: 1,
        id: "incident-1",
        correlation: "incident-2",
        code: "git.command-failed",
        at: "2026-12-10T11:58:00.000Z",
        firstAt: "2026-12-10T11:40:00.000Z",
        outcome: "unknown",
        severity: "error",
        subsystem: "git",
        operation: "command",
        occurrences: 3,
        metadata: { exitCode: 128 },
        provider: "codex",
        explanation: diagnosticDefinition("git.command-failed"),
      }],
      events: [],
    });
    for (const identifier of [projectId, conversationId, turnId, requestId, "11111111-1111-4111-8111-111111111111", "66666666", "conversation.delete"]) {
      expect(seed.description).not.toContain(identifier);
    }
  });

  it("leaves the provider unselected and omits absent metadata when the incident has none", () => {
    const seed = incidentReportSeed(record({
      code: "discord.webhook-missing", context: {}, metadata: { httpStatus: 404 }, outcome: "not-started", occurrences: 1,
    }), { persistence: "available", generatedAt });
    expect(seed.providerId).toBe("");
    expect(seed.description).toContain("- HTTP status: 404");
    expect(seed.description).not.toContain("Exit code");
    const exported = evidence(seed.description) as { records: Array<Record<string, unknown>> };
    expect(exported.records[0]).not.toHaveProperty("provider");
  });

  it("produces a valid reporter input for every catalog code that the reporter's scrub leaves unchanged", () => {
    for (const code of diagnosticRecordSchema.shape.code.options) {
      const seed = incidentReportSeed(record({ code }), { persistence: "available", generatedAt });
      expect(seed.description.length).toBeLessThanOrEqual(REPORT_TEXT_LIMIT);
      expect(issueReportInputSchema.safeParse({
        description: seed.description, steps: "", providerId: seed.providerId || null, attachDiagnostics: true,
      }).success).toBe(true);
      // Nothing private to remove: the reporter's own redaction finds nothing to change.
      expect(scrubReportText(seed.description)).toBe(seed.description.trim());
    }
  });
});
