import type { ChangeTier } from "./change-classifier.mjs";

export interface NativePlatform {
  label: string;
  runner: string;
  artifact: string;
  arch: string;
  timeout_minutes: number;
  isolated_shards: number;
  isolated_workers: number;
  electron_timeout_minutes: number;
  release_platform?: string;
  release_package_script?: string;
  app_path: string;
  unpacked_dir?: string;
  docker_platform?: string;
}

export interface MatrixPlatform extends NativePlatform {
  run_recovery_e2e: boolean;
}

export interface ElectronMatrixEntry extends NativePlatform {
  phase: "display-sensitive" | "isolated";
  shard?: string;
  runtime_recovery: boolean;
  check: string;
  evidence_artifact: string;
}

export interface ReusedRun {
  runId: number;
  pullRequest: number;
  sourceHead: string;
}

export interface EvidencePlanOptions {
  head: string;
  sourceHead?: string;
  base?: string | null;
  baselineReason?: string;
  event?: string;
  draft?: boolean;
  paths?: string[];
  versionOnlyPackageFiles?: Iterable<string>;
  reusedRun?: ReusedRun | null;
}

export type EvidenceLane = "nightly" | "main-reused" | "main" | "draft" | "merge" | "unknown";

export interface GatePlan {
  schemaVersion: 2;
  head: string;
  sourceHead: string;
  base: string | null;
  baselineReason: string;
  event: string;
  lane: EvidenceLane;
  tier: ChangeTier;
  changedFileCount: number;
  requiredJobs: string[];
  platforms: string[];
  reusedRun: ReusedRun | null;
}

export interface EvidencePlan extends GatePlan {
  paths: string[];
  reasons: string[];
  fullCertification: boolean;
  matrix: { include: MatrixPlatform[] };
  electronMatrix: { include: ElectronMatrixEntry[] };
  renderer: boolean;
  platformBenchmarks: boolean;
  desktopBenchmarks: boolean;
  performanceSmoke: boolean;
  userDocs: boolean;
}

export const PLATFORMS: readonly NativePlatform[];
export const EVIDENCE_JOBS: Readonly<Record<string, string>>;

export function electronEntries(platform: NativePlatform): ElectronMatrixEntry[];
export function createEvidencePlan(options: EvidencePlanOptions): EvidencePlan;
export function planForGate(plan: EvidencePlan): GatePlan;
export function outputsForEvidencePlan(plan: EvidencePlan): string;
export function evaluateMergeEvidence(plan: GatePlan | EvidencePlan | null, evidence: {
  head: string;
  sourceHead: string;
  event: string;
  draft: boolean;
  needsResults: Record<string, string | undefined>;
}): string[];
