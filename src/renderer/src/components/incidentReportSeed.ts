import type { ProviderId } from "@shared/contracts";
import { diagnosticDefinition, type DiagnosticPage, type DiagnosticRecord } from "@shared/application-diagnostics";
import { diagnosticExportReferences, projectDiagnosticRecord, renderDiagnosticExport } from "@shared/diagnostic-export";
import { REPORT_PROVIDER_IDS, REPORT_TEXT_LIMIT } from "@shared/issue-report";

/** A starting point for the issue reporter's form. The user edits it, previews it and confirms it as usual. */
export interface IssueReportSeed {
  description: string;
  providerId: ProviderId | "";
}

function reportProvider(providerId: DiagnosticRecord["context"]["providerId"]): ProviderId | "" {
  return providerId && (REPORT_PROVIDER_IDS as readonly string[]).includes(providerId) ? providerId : "";
}

/**
 * Builds the reporter's form from one incident. The evidence is the same
 * allowlisted projection Copy incident and Export… produce, so no project,
 * chat, turn or request identifier, name or path is added; the summary lines
 * come only from the incident's catalog entry and its bounded fields.
 */
export function incidentReportSeed(
  record: DiagnosticRecord,
  { persistence, generatedAt }: { persistence: DiagnosticPage["persistence"]; generatedAt: string },
): IssueReportSeed {
  const definition = diagnosticDefinition(record.code);
  const facts = [
    `- Cause: ${definition.cause}`,
    `- Suggested next step: ${definition.nextStep}`,
    `- Code: ${record.code}`,
    `- Subsystem: ${record.subsystem} · Operation: ${record.operation}`,
    `- Severity: ${record.severity} · Outcome: ${record.outcome}`,
    `- Occurrences: ${record.occurrences}`,
    `- First observed: ${record.firstAt} · Last observed: ${record.at}`,
    ...(record.metadata.exitCode !== undefined ? [`- Exit code: ${record.metadata.exitCode}`] : []),
    ...(record.metadata.httpStatus !== undefined ? [`- HTTP status: ${record.metadata.httpStatus}`] : []),
  ];
  const summary = [
    `Diagnostics incident: ${definition.title}`,
    "",
    "What I was doing when this happened:",
    "",
    "",
    "Inertia recorded:",
    ...facts,
  ].join("\n");
  const evidence = renderDiagnosticExport({
    generatedAt,
    persistence,
    truncated: false,
    records: [projectDiagnosticRecord(record, diagnosticExportReferences())],
    events: [],
  });
  const withEvidence = `${summary}\n\nRedacted incident record:\n\`\`\`json\n${evidence}\n\`\`\``;
  return {
    // The catalog keeps this far below the limit; never send a truncated record.
    description: withEvidence.length <= REPORT_TEXT_LIMIT ? withEvidence : summary.slice(0, REPORT_TEXT_LIMIT),
    providerId: reportProvider(record.context.providerId),
  };
}
