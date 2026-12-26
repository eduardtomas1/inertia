import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  acknowledgedReleaseVersionAfterDismissal,
  initialAcknowledgedReleaseVersion,
  isReleaseVersion,
  pendingReleaseHighlights,
  type ReleaseHighlightVersion,
} from "../shared/release-highlights.js";
import {
  readSecureAtomicStateStrict,
  writeSecureAtomicState,
} from "./secure-atomic-state.js";

export const RELEASE_HIGHLIGHTS_FILE_NAME = "release-highlights.json";
const MAX_STATE_BYTES = 256;

export interface ReleaseHighlightsLedger {
  pendingVersion(): ReleaseHighlightVersion | null;
  acknowledge(): void;
}

interface ReleaseHighlightsLedgerOptions {
  directory: string;
  earlierSessionMarker: string;
  currentVersion: string;
  defer(task: () => void): void;
  onPersistFailure(error: unknown): void;
}

type StoredAcknowledgement =
  | { state: "recorded"; acknowledgedVersion: string | null }
  | { state: "missing" }
  | { state: "damaged" };

function storedAcknowledgement(path: string): StoredAcknowledgement {
  let text: string | null;
  try {
    text = readSecureAtomicStateStrict(path, MAX_STATE_BYTES);
  } catch {
    return { state: "damaged" };
  }
  if (text === null) return { state: "missing" };
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return { state: "damaged" };
    }
    const keys = Object.keys(value);
    const acknowledgedVersion = (value as { acknowledgedVersion?: unknown }).acknowledgedVersion;
    if (keys.length !== 1 || keys[0] !== "acknowledgedVersion") return { state: "damaged" };
    if (acknowledgedVersion !== null && !isReleaseVersion(acknowledgedVersion)) {
      return { state: "damaged" };
    }
    return { state: "recorded", acknowledgedVersion };
  } catch {
    return { state: "damaged" };
  }
}

export function openReleaseHighlightsLedger(
  options: ReleaseHighlightsLedgerOptions,
): ReleaseHighlightsLedger {
  const { currentVersion } = options;
  if (!isReleaseVersion(currentVersion)) {
    return { pendingVersion: () => null, acknowledge: () => undefined };
  }
  const path = join(options.directory, RELEASE_HIGHLIGHTS_FILE_NAME);
  const stored = storedAcknowledgement(path);
  let acknowledgedVersion = stored.state === "recorded"
    ? stored.acknowledgedVersion
    : stored.state === "damaged"
      ? currentVersion
      : initialAcknowledgedReleaseVersion({
          currentVersion,
          profileHasEarlierSessions: existsSync(options.earlierSessionMarker),
        });
  const persist = (): void => {
    try {
      writeSecureAtomicState(path, JSON.stringify({ acknowledgedVersion }), MAX_STATE_BYTES);
    } catch (error) {
      options.onPersistFailure(error);
    }
  };
  if (stored.state !== "recorded") options.defer(persist);
  return {
    pendingVersion: () => pendingReleaseHighlights({ currentVersion, acknowledgedVersion }),
    acknowledge: () => {
      const next = acknowledgedReleaseVersionAfterDismissal(acknowledgedVersion, currentVersion);
      if (next === acknowledgedVersion) return;
      acknowledgedVersion = next;
      persist();
    },
  };
}
