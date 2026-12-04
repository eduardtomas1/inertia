export interface ReleaseUnitCheck {
  label: string;
  runner: string;
  platform: string;
  arch: string;
  evidence: string;
  unit_command: string;
  timeout_minutes: number;
  ci_jobs: readonly string[];
}

export interface ReleaseElectronCheck {
  check: string;
  runner: string;
  platform: string;
  arch: string;
  phase: "display-sensitive" | "isolated";
  shard?: string;
  isolated_workers: number;
  runtime_recovery: boolean;
  evidence: string;
  timeout_minutes: number;
  ci_jobs: readonly string[];
}

export interface EvidenceSource {
  run: { id: number; head_sha: string; [key: string]: unknown };
  jobs: Array<Record<string, unknown>>;
  label: string;
}

export interface ReusedCheckProof {
  name: string;
  runId: number;
  url: string | null;
  source: string;
}

export interface ReleaseCheckPlan {
  unit: { include: Array<Omit<ReleaseUnitCheck, "ci_jobs">> };
  electron: { include: Array<Omit<ReleaseElectronCheck, "ci_jobs">> };
  reused: Array<{ kind: "unit" | "electron"; check: string; proofs: ReusedCheckProof[] }>;
}

export const MAX_EVIDENCE_AGE_MS: number;
export const EVIDENCE_CONTRACT_PATHS: readonly string[];

export function evidenceContractDifferences(options: {
  releaseSha: string;
  plannerRef?: string;
  git?: (args: string[]) => string | null;
}): string[];
export const RELEASE_UNIT_CHECKS: readonly ReleaseUnitCheck[];
export const RELEASE_ELECTRON_CHECKS: readonly ReleaseElectronCheck[];

export function planReleaseChecks(
  sources: EvidenceSource[],
  checks?: {
    unitChecks?: readonly ReleaseUnitCheck[];
    electronChecks?: readonly ReleaseElectronCheck[];
  },
): ReleaseCheckPlan;

export function collectEvidence(options: {
  releaseSha: string;
  repository: string;
  runId: number;
  api?: (endpoint: string, timeoutMs?: number) => unknown;
  git?: (args: string[]) => string | null;
  now?: () => number;
}): { sources: EvidenceSource[]; notes: string[] };

export function releaseEvidenceOutputs(plan: ReleaseCheckPlan): string;
export function releaseEvidenceSummary(plan: ReleaseCheckPlan, notes: string[]): string;
