import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProviderMaintenanceNotice } from "../../src/renderer/src/components/ProviderMaintenanceNotice";
import type { ProviderMaintenanceOperation, ProviderMaintenanceStatus } from "../../src/shared/provider-maintenance";
import { queryStatusItem, StatusHarness, statusItem } from "./support/status-surface";

const status: ProviderMaintenanceStatus = {
  providerId: "codex",
  installedVersion: "1.0.0",
  latestVersion: null,
  versionStatus: "unknown",
  freshness: "unavailable",
  checkedAt: null,
  installMethod: "npm-global",
  updateAvailability: "instructions-only",
  updateLabel: null,
  instructionsUrl: "https://github.com/openai/codex#installing-and-running-codex-cli",
  message: "Latest-version check timed out. This Codex installation is not writable by your account.",
  manualCommand: null,
};

describe("Settings provider maintenance", () => {
  it("offers instructions and lets an unavailable check recover after a completed operation", async () => {
    const onRefresh = vi.fn(async () => undefined);
    const onOpenInstructions = vi.fn();
    const props = {
      providerLabel: "Codex",
      status,
      operation: null as ProviderMaintenanceOperation | null,
      showStatus: true,
      dismissible: false,
      onRefresh,
      onOpenInstructions,
      onUpdate: vi.fn(async () => undefined),
      onCancel: vi.fn(async () => undefined),
    };
    const { rerender } = render(<ProviderMaintenanceNotice {...props} />);
    expect(screen.getByText(/not writable by your account/u)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Update" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Instructions" }));
    expect(onOpenInstructions).toHaveBeenCalledWith(status.instructionsUrl);
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    rerender(<ProviderMaintenanceNotice {...props} operation={{
      id: "completed", providerId: "codex", status: "succeeded", startedAt: null,
      finishedAt: "2026-09-28T10:00:00Z", beforeVersion: "0.9.0", afterVersion: "1.0.0",
      targetVersion: "1.0.0", message: "Provider updated.", output: null, outputTruncated: false,
    }} />);
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(2));
    expect(props.onUpdate).not.toHaveBeenCalled();
  });

  it("shows the exact command when Inertia cannot run the update itself", () => {
    const props = {
      providerLabel: "Codex",
      operation: null,
      showStatus: true,
      dismissible: false,
      onRefresh: vi.fn(async () => undefined),
      onOpenInstructions: vi.fn(),
      onUpdate: vi.fn(async () => undefined),
      onCancel: vi.fn(async () => undefined),
    };
    const { rerender } = render(<ProviderMaintenanceNotice {...props} status={{
      ...status,
      message: "Your account cannot write this installation.",
      manualCommand: "sudo npm install -g --prefix /usr @openai/codex@1.1.0",
    }} />);
    expect(screen.getByText(/Your account cannot write this installation\./u)).toBeInTheDocument();
    expect(screen.getByText("sudo npm install -g --prefix /usr @openai/codex@1.1.0").tagName).toBe("CODE");
    expect(screen.queryByRole("button", { name: /Update/u })).not.toBeInTheDocument();

    rerender(<ProviderMaintenanceNotice {...props} status={{
      ...status,
      latestVersion: "1.1.0",
      versionStatus: "update-available",
      updateAvailability: "available",
      message: null,
      manualCommand: "npm install -g --prefix ~/.npm-global @openai/codex@1.1.0",
    }} />);
    expect(screen.getByRole("button", { name: "Update" })).toBeInTheDocument();
    expect(screen.queryByText(/npm install/u)).not.toBeInTheDocument();
  });
});

describe("Chat provider maintenance status", () => {
  const available: ProviderMaintenanceStatus = {
    ...status,
    installedVersion: "1.2.3",
    latestVersion: "1.3.0",
    versionStatus: "update-available",
    freshness: "fresh",
    checkedAt: "2026-07-27T12:00:00.000Z",
    updateAvailability: "available",
    updateLabel: "Update Codex",
    message: null,
  };
  const running: ProviderMaintenanceOperation = {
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
  };
  const actions = () => ({
    onRefresh: vi.fn(async () => undefined),
    onUpdate: vi.fn(async () => undefined),
    onCancel: vi.fn(async () => undefined),
    onOpenInstructions: vi.fn(),
  });
  const show = (
    maintenanceStatus: ProviderMaintenanceStatus,
    operation: ProviderMaintenanceOperation | null = null,
    handlers = actions(),
    providerLabel = "Codex",
  ) => ({
    handlers,
    view: render(
      <StatusHarness>
        <ProviderMaintenanceNotice providerLabel={providerLabel} status={maintenanceStatus} operation={operation} {...handlers} />
      </StatusHarness>,
    ),
  });
  const title = (): string => statusItem().querySelector(".status-title")?.textContent ?? "";

  afterEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  it("offers one Update action in the status surface only when the backend allows it, after a confirmation", async () => {
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    vi.stubGlobal("confirm", confirm);
    const { handlers } = show(available);

    expect(title()).toBe("Codex update available");
    expect(statusItem()).toHaveAttribute("data-status-kind", "routine");
    expect(statusItem()).toHaveAttribute("data-status-tone", "neutral");
    expect(statusItem()).toHaveTextContent("Installed 1.2.3 · Latest 1.3.0");
    expect(within(statusItem()).queryByRole("button", { name: "Instructions" })).toBeNull();
    expect(within(statusItem()).getByRole("button", { name: "Dismiss Codex update notice" })).toBeInTheDocument();

    fireEvent.click(within(statusItem()).getByRole("button", { name: "Update" }));
    expect(handlers.onUpdate).not.toHaveBeenCalled();
    fireEvent.click(within(statusItem()).getByRole("button", { name: "Update" }));
    await waitFor(() => expect(handlers.onUpdate).toHaveBeenCalledOnce());
    expect(confirm).toHaveBeenLastCalledWith("Update Codex from 1.2.3 to 1.3.0?");
  });

  it("routes instructions-only advisories to official instructions without pretending to update", () => {
    const { handlers } = show({ ...available, updateAvailability: "instructions-only" });

    expect(within(statusItem()).queryByRole("button", { name: "Update" })).toBeNull();
    fireEvent.click(within(statusItem()).getByRole("button", { name: "Instructions" }));
    expect(handlers.onOpenInstructions).toHaveBeenCalledWith(status.instructionsUrl);
  });

  it("shows a running update as busy with Cancel, and never shows output, arguments, or paths", async () => {
    const { handlers, view } = show(available, running);

    expect(title()).toBe("Updating");
    expect(statusItem()).toHaveAttribute("aria-busy", "true");
    expect(statusItem()).toHaveTextContent("Updating Codex safely.");
    expect(statusItem()).not.toHaveTextContent("SECRET");
    expect(statusItem()).not.toHaveTextContent("/private/path");
    expect(within(statusItem()).queryByRole("button", { name: "Dismiss Codex update notice" })).toBeNull();
    fireEvent.click(within(statusItem()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(handlers.onCancel).toHaveBeenCalledWith(running.id));

    view.rerender(
      <StatusHarness>
        <ProviderMaintenanceNotice providerLabel="Codex" status={available} {...handlers} operation={{
          ...running,
          status: "failed",
          finishedAt: "2026-07-27T12:02:00.000Z",
          message: "The provider update failed.",
        }} />
      </StatusHarness>,
    );
    expect(title()).toBe("Update failed");
    expect(statusItem()).toHaveAttribute("data-status-tone", "danger");
    expect(statusItem()).not.toHaveAttribute("aria-busy");
    expect(statusItem()).toHaveTextContent("The provider update failed.");
    expect(statusItem()).not.toHaveTextContent("npm install");
  });

  it("does not call an unapplied update current", () => {
    show(available, {
      ...running,
      status: "unchanged",
      message: "Update completed, but the installed version still appears unchanged.",
    });

    expect(title()).toBe("Version unchanged");
    expect(statusItem()).not.toHaveTextContent("Already current");
  });

  it("stays out of the chat when the provider is current, unknown, or only offers a provider-managed check", () => {
    const current = show({ ...available, latestVersion: "1.2.3", versionStatus: "current", updateAvailability: "unavailable" });
    expect(queryStatusItem()).toBeNull();
    current.view.unmount();

    const unknown = show(status);
    expect(queryStatusItem()).toBeNull();
    unknown.view.unmount();

    show({
      ...status,
      providerId: "cursor",
      installedVersion: null,
      installMethod: "provider-managed",
      updateAvailability: "available",
      updateLabel: "Update Cursor",
      message: "Cursor does not publish a machine-readable latest version.",
    }, null, actions(), "Cursor");
    expect(queryStatusItem()).toBeNull();
  });

  it("lets a new update supersede a dismissed finished operation", () => {
    const completed: ProviderMaintenanceOperation = {
      ...running,
      status: "succeeded",
      finishedAt: "2026-07-27T12:02:00.000Z",
      afterVersion: "1.3.0",
      message: "Provider updated.",
    };
    window.sessionStorage.setItem("inertia:provider-maintenance-operations-dismissed:v1", JSON.stringify([completed.id]));
    show({ ...available, installedVersion: "1.3.0", latestVersion: "1.4.0" }, completed);

    expect(title()).toBe("Codex update available");
    expect(within(statusItem()).getByRole("button", { name: "Update" })).toBeInTheDocument();
    expect(statusItem()).not.toHaveTextContent("Updated to 1.3.0");
    expect(statusItem()).not.toHaveTextContent("Provider updated.");
  });

  it("dismisses an update for the chat and still offers it in Settings", () => {
    const { handlers, view } = show(available);
    fireEvent.click(within(statusItem()).getByRole("button", { name: "Dismiss Codex update notice" }));
    expect(queryStatusItem()).toBeNull();
    expect(JSON.parse(window.localStorage.getItem("inertia:provider-updates-dismissed:v1")!)).toEqual({ codex: "1.3.0" });
    view.unmount();

    render(<ProviderMaintenanceNotice providerLabel="Codex" status={available} operation={null} showStatus dismissible={false} {...handlers} />);
    expect(screen.getByText("Codex update available")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Dismiss Codex update notice" })).toBeNull();
  });
});

describe("Settings provider maintenance status", () => {
  const handlers = {
    onRefresh: vi.fn(async () => undefined),
    onUpdate: vi.fn(async () => undefined),
    onCancel: vi.fn(async () => undefined),
    onOpenInstructions: vi.fn(),
  };

  it.each(["current", "unknown"] as const)("keeps %s status, its reason and one Check visible", (versionStatus) => {
    render(<ProviderMaintenanceNotice providerLabel="Codex" operation={null} showStatus dismissible={false} {...handlers} status={{
      ...status,
      versionStatus,
      message: "This Codex installation is not writable by your account. See Instructions.",
    }} />);

    expect(screen.getByText(/not writable by your account/u)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Instructions" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Check" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
  });

  it("offers a provider-managed action when version discovery is unavailable", () => {
    render(<ProviderMaintenanceNotice providerLabel="Cursor" operation={null} showStatus showManagedUpdateAction
      dismissible={false} {...handlers} status={{
        ...status,
        providerId: "cursor",
        installedVersion: null,
        installMethod: "provider-managed",
        updateAvailability: "available",
        updateLabel: "Update Cursor",
        message: "Cursor does not publish a machine-readable latest version.",
      }} />);

    expect(screen.getByText("Cursor maintenance")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check & update" })).toBeInTheDocument();
    expect(screen.getByText("Cursor does not publish a machine-readable latest version.")).toBeInTheDocument();
    expect(screen.queryByText("Cursor update available")).toBeNull();
    expect(screen.queryByText(/Latest/u)).toBeNull();
  });
});
