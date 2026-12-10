import {
  diagnosticDefinition,
  type DiagnosticEventEntry,
  type DiagnosticPage,
  type DiagnosticRecord,
} from "./application-diagnostics";

export const DIAGNOSTIC_EXPORT_PRIVACY = "Context identifiers, names, paths, URLs, credentials and all user/provider content are omitted. Correlation references are local to this export.";

export type DiagnosticExportRecord = Omit<DiagnosticRecord, "id" | "correlationId" | "context" | "runtimeGeneration"> & {
  id: string;
  correlation: string;
  provider?: NonNullable<DiagnosticRecord["context"]["providerId"]>;
  explanation: ReturnType<typeof diagnosticDefinition>;
};

/**
 * Per-export pseudonyms preserve correlation within one report without
 * exporting project/chat/turn/request IDs or stable cross-report identifiers.
 */
export function diagnosticExportReferences(): (id: string) => string {
  const references = new Map<string, string>();
  return (id) => {
    const current = references.get(id) ?? `incident-${references.size + 1}`;
    references.set(id, current);
    return current;
  };
}

/** The only shape of an incident that leaves Inertia: an allowlist, never a redaction pass. */
export function projectDiagnosticRecord(
  { id, correlationId, context, runtimeGeneration: _generation, ...record }: DiagnosticRecord,
  reference: (id: string) => string,
): DiagnosticExportRecord {
  return {
    ...record,
    id: reference(id), correlation: reference(correlationId),
    ...(context.providerId ? { provider: context.providerId } : {}),
    explanation: diagnosticDefinition(record.code),
  };
}

export function renderDiagnosticExport({ generatedAt, persistence, truncated, records, events }: {
  generatedAt: string;
  persistence: DiagnosticPage["persistence"];
  truncated: boolean;
  records: readonly DiagnosticExportRecord[];
  events: readonly Omit<DiagnosticEventEntry, "id">[];
}): string {
  return JSON.stringify({
    schemaVersion: 1, generatedAt,
    privacy: DIAGNOSTIC_EXPORT_PRIVACY,
    persistence,
    ...(truncated ? { truncated: true } : {}),
    records,
    events,
  }, null, 2);
}
