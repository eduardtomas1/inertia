export const ABSENT_ANNOTATION: string;

export interface EvidenceCapture {
  name: string;
  status: "captured" | "absent" | "failed";
  since?: string;
}

export interface EvidenceManifest {
  version: string;
  commit: string;
  baseline: boolean;
  captures: EvidenceCapture[];
}

export interface EvidenceReportSuite {
  specs?: Array<{
    title: string;
    tests?: Array<{ status: string; annotations: Array<{ type: string; description?: string }> }>;
  }>;
  suites?: EvidenceReportSuite[];
}

export interface CaptureDifference {
  differing: number;
  total: number;
  resized?: boolean;
}

export interface EvidenceComparison {
  changed: Array<CaptureDifference & { name: string }>;
  unchanged: string[];
  added: string[];
  failedBefore: string[];
  failedAfter: string[];
}

export type BundleMeasurements = Record<string, number>;

export function captureManifest(report: { suites?: EvidenceReportSuite[] }): EvidenceCapture[];
export function joinManifests(
  manifests: ReadonlyArray<EvidenceManifest & { shard: { index: number; total: number } }>,
): EvidenceManifest;
export function differingPixels(before: ArrayLike<number>, after: ArrayLike<number>): number;
export function compareCaptures(input: {
  before: readonly EvidenceCapture[];
  after: readonly EvidenceCapture[];
  difference: (name: string) => Promise<CaptureDifference>;
}): Promise<EvidenceComparison>;
export function bundleTable(before: BundleMeasurements | null, after: BundleMeasurements | null): string[];
export function evidenceSummary(input: {
  beforeCommit: string;
  afterCommit: string;
  pullRequestCommit?: string;
  comparison: EvidenceComparison;
  recordings: readonly EvidenceCapture[];
  bundle: { before: BundleMeasurements | null; after: BundleMeasurements | null };
}): string;
