import { describe, expect, it } from "vitest";

import {
  RELEASE_HIGHLIGHT_VERSIONS,
  acknowledgedReleaseVersionAfterDismissal,
  compareReleaseVersions,
  initialAcknowledgedReleaseVersion,
  isReleaseVersion,
  pendingReleaseHighlights,
  type ReleaseHighlightVersion,
} from "../../src/shared/release-highlights";

const versions = ["0.0.97", "0.0.99", "0.1.2"] as unknown as readonly ReleaseHighlightVersion[];

function pendingAfterLaunch(history: {
  currentVersion: string;
  recorded?: string | null;
  profileHasEarlierSessions: boolean;
}): string | null {
  const acknowledgedVersion = history.recorded === undefined
    ? initialAcknowledgedReleaseVersion(history)
    : history.recorded;
  return pendingReleaseHighlights({ currentVersion: history.currentVersion, acknowledgedVersion, versions });
}

describe("release highlight versions", () => {
  it("accepts only plain major.minor.patch versions", () => {
    expect(["0.0.97", "1.20.300", "0.0.0"].every(isReleaseVersion)).toBe(true);
    expect(["0.0.97-canary.1", "v0.0.97", "0.0", "0.0.097", "1.2.3.4", "", null, 97, "0.0.1234567"]
      .some(isReleaseVersion)).toBe(false);
  });

  it("orders versions numerically, not as text", () => {
    expect(compareReleaseVersions("0.0.100", "0.0.99")).toBe(1);
    expect(compareReleaseVersions("0.1.0", "0.0.99")).toBe(1);
    expect(compareReleaseVersions("0.0.97", "0.0.97")).toBe(0);
    expect(compareReleaseVersions("0.0.96", "1.0.0")).toBe(-1);
    expect(() => compareReleaseVersions("0.0.97", "latest")).toThrow("major.minor.patch");
  });

  it("lists registered releases as valid, distinct versions", () => {
    expect(RELEASE_HIGHLIGHT_VERSIONS.every(isReleaseVersion)).toBe(true);
    expect(new Set(RELEASE_HIGHLIGHT_VERSIONS).size).toBe(RELEASE_HIGHLIGHT_VERSIONS.length);
  });
});

describe("whether release highlights are pending", () => {
  it("shows nothing on a fresh install, even on a release that has highlights", () => {
    expect(pendingAfterLaunch({ currentVersion: "0.0.97", profileHasEarlierSessions: false })).toBeNull();
    expect(pendingAfterLaunch({ currentVersion: "0.1.2", profileHasEarlierSessions: false })).toBeNull();
  });

  it("shows the release to a profile that ran before highlights were recorded", () => {
    expect(pendingAfterLaunch({ currentVersion: "0.0.97", profileHasEarlierSessions: true })).toBe("0.0.97");
  });

  it("stays quiet on a build that has nothing new for that profile", () => {
    expect(pendingAfterLaunch({ currentVersion: "0.0.96", profileHasEarlierSessions: true })).toBeNull();
    expect(pendingAfterLaunch({ currentVersion: "0.0.98", recorded: "0.0.97", profileHasEarlierSessions: true })).toBeNull();
    expect(pendingAfterLaunch({ currentVersion: "0.0.97", recorded: "0.0.97", profileHasEarlierSessions: true })).toBeNull();
  });

  it("shows a release once the profile updates past what it acknowledged", () => {
    expect(pendingAfterLaunch({ currentVersion: "0.0.99", recorded: "0.0.98", profileHasEarlierSessions: true })).toBe("0.0.99");
    expect(pendingAfterLaunch({ currentVersion: "0.0.97", recorded: "0.0.96", profileHasEarlierSessions: true })).toBe("0.0.97");
  });

  it("offers only the newest release when several were skipped", () => {
    expect(pendingAfterLaunch({ currentVersion: "0.1.5", recorded: "0.0.96", profileHasEarlierSessions: true })).toBe("0.1.2");
    expect(pendingAfterLaunch({ currentVersion: "0.1.5", profileHasEarlierSessions: true })).toBe("0.1.2");
    expect(pendingAfterLaunch({ currentVersion: "0.1.0", recorded: "0.0.96", profileHasEarlierSessions: true })).toBe("0.0.99");
  });

  it("never shows a release newer than the running build", () => {
    expect(pendingAfterLaunch({ currentVersion: "0.0.98", recorded: null, profileHasEarlierSessions: true })).toBe("0.0.97");
    expect(pendingAfterLaunch({ currentVersion: "0.0.96", recorded: null, profileHasEarlierSessions: true })).toBeNull();
  });

  it("shows nothing after a downgrade and does not repeat when the update returns", () => {
    const acknowledged = acknowledgedReleaseVersionAfterDismissal("0.0.96", "0.0.99");
    expect(acknowledged).toBe("0.0.99");
    expect(pendingAfterLaunch({ currentVersion: "0.0.97", recorded: acknowledged, profileHasEarlierSessions: true })).toBeNull();
    expect(acknowledgedReleaseVersionAfterDismissal(acknowledged, "0.0.97")).toBe("0.0.99");
    expect(pendingAfterLaunch({ currentVersion: "0.0.99", recorded: acknowledged, profileHasEarlierSessions: true })).toBeNull();
  });

  it("covers every release up to the running build when one is dismissed", () => {
    expect(acknowledgedReleaseVersionAfterDismissal(null, "0.1.5")).toBe("0.1.5");
    expect(pendingAfterLaunch({ currentVersion: "0.1.5", recorded: "0.1.5", profileHasEarlierSessions: true })).toBeNull();
  });

  it("treats a Canary profile like any other profile with its own history", () => {
    const stable = { currentVersion: "0.0.99", recorded: "0.0.99", profileHasEarlierSessions: true };
    const canary = { currentVersion: "0.0.99", profileHasEarlierSessions: true };
    const newCanary = { currentVersion: "0.0.99", profileHasEarlierSessions: false };
    expect(pendingAfterLaunch(stable)).toBeNull();
    expect(pendingAfterLaunch(canary)).toBe("0.0.99");
    expect(pendingAfterLaunch(newCanary)).toBeNull();
  });

  it("shows nothing when the running build has no usable version", () => {
    expect(pendingReleaseHighlights({ currentVersion: "0.0.97-dev", acknowledgedVersion: null, versions })).toBeNull();
  });
});
