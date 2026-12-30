export const RELEASE_HIGHLIGHT_VERSIONS = ["0.0.97", "0.0.98"] as const;

export type ReleaseHighlightVersion = (typeof RELEASE_HIGHLIGHT_VERSIONS)[number];

export interface ReleaseHighlightsPage {
  version: ReleaseHighlightVersion;
  url: string;
}

export interface ReleaseHighlightsStatus {
  channel: "stable" | "canary";
  currentVersion: string;
  pendingVersion: ReleaseHighlightVersion | null;
  releasePages: ReleaseHighlightsPage[];
}

const RELEASE_VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/u;

export function isReleaseVersion(value: unknown): value is string {
  return typeof value === "string" && RELEASE_VERSION.test(value);
}

export function compareReleaseVersions(left: string, right: string): number {
  const leftParts = RELEASE_VERSION.exec(left);
  const rightParts = RELEASE_VERSION.exec(right);
  if (!leftParts || !rightParts) {
    throw new Error("Release versions must use major.minor.patch.");
  }
  for (const index of [1, 2, 3]) {
    const difference = Number(leftParts[index]) - Number(rightParts[index]);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}

export function initialAcknowledgedReleaseVersion(options: {
  currentVersion: string;
  profileHasEarlierSessions: boolean;
}): string | null {
  return options.profileHasEarlierSessions ? null : options.currentVersion;
}

export function pendingReleaseHighlights(options: {
  currentVersion: string;
  acknowledgedVersion: string | null;
  versions?: readonly ReleaseHighlightVersion[];
}): ReleaseHighlightVersion | null {
  const { currentVersion, acknowledgedVersion } = options;
  const versions = options.versions ?? RELEASE_HIGHLIGHT_VERSIONS;
  if (!isReleaseVersion(currentVersion)) return null;
  const unseen = versions.filter((version) => (
    compareReleaseVersions(version, currentVersion) <= 0
    && (
      acknowledgedVersion === null
      || compareReleaseVersions(version, acknowledgedVersion) > 0
    )
  ));
  return unseen.reduce<ReleaseHighlightVersion | null>((newest, version) => (
    newest === null || compareReleaseVersions(version, newest) > 0 ? version : newest
  ), null);
}

export function acknowledgedReleaseVersionAfterDismissal(
  acknowledgedVersion: string | null,
  currentVersion: string,
): string {
  return acknowledgedVersion !== null
    && compareReleaseVersions(acknowledgedVersion, currentVersion) > 0
    ? acknowledgedVersion
    : currentVersion;
}
