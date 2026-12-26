import { describe, expect, it } from "vitest";

import { shouldShowProviderMaintenanceNotice } from "../../src/renderer/src/components/ProviderMaintenanceNotice";
import type { ProviderMaintenanceOperation } from "../../src/shared/contracts";

function operation(
  update: Partial<ProviderMaintenanceOperation> = {},
): ProviderMaintenanceOperation {
  return {
    id: "b2dd9572-a7dd-4f52-a67f-7fb9dcb8f504",
    providerId: "codex",
    status: "running",
    startedAt: "2026-07-27T12:01:00.000Z",
    finishedAt: null,
    beforeVersion: "1.2.3",
    afterVersion: null,
    targetVersion: "1.3.0",
    message: "Updating Codex safely.",
    output: "SECRET=/private/path npm install --global package",
    outputTruncated: false,
    ...update,
  };
}

describe("provider maintenance notice", () => {
  it("removes a dismissed terminal operation from the composer notice", () => {
    const completed = operation({
      status: "succeeded",
      finishedAt: "2026-07-27T12:02:00.000Z",
      afterVersion: "1.3.0",
    });

    expect(shouldShowProviderMaintenanceNotice({
      operation: completed,
      updateAvailable: false,
      updateDismissed: false,
      operationDismissed: false,
    })).toBe(true);
    expect(shouldShowProviderMaintenanceNotice({
      operation: completed,
      updateAvailable: false,
      updateDismissed: false,
      operationDismissed: true,
    })).toBe(false);
    expect(shouldShowProviderMaintenanceNotice({
      operation: completed,
      updateAvailable: true,
      updateDismissed: false,
      operationDismissed: true,
    })).toBe(true);
    expect(shouldShowProviderMaintenanceNotice({
      operation: completed,
      updateAvailable: true,
      updateDismissed: true,
      operationDismissed: true,
    })).toBe(false);
    expect(shouldShowProviderMaintenanceNotice({
      operation: operation(),
      updateAvailable: true,
      updateDismissed: true,
      operationDismissed: true,
    })).toBe(true);
  });
});
