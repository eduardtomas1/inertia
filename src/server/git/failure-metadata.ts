import type { DiagnosticMetadata } from "../../shared/application-diagnostics";

function exitCodeOf(error: unknown): number | null {
  if (!(error instanceof Error) || error.name !== "GitError" || !("exitCode" in error)) return null;
  const exitCode = error.exitCode;
  return typeof exitCode === "number" && Number.isInteger(exitCode)
    && exitCode >= -255 && exitCode <= 255 ? exitCode : null;
}

/**
 * The diagnostics metadata a failed Git operation established: only the
 * process exit status, read from the Git subsystem's own error or the one a
 * wrapper (such as a checkpoint error) kept as its direct cause. Read
 * structurally so incident reporters need no Git import; messages, stderr,
 * arguments and paths never enter the incident.
 */
export function gitFailureMetadata(error: unknown): DiagnosticMetadata {
  const exitCode = exitCodeOf(error) ?? (error instanceof Error ? exitCodeOf(error.cause) : null);
  return exitCode === null ? {} : { exitCode };
}
