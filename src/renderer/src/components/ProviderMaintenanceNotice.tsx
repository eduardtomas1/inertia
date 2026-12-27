import {
  CircleAlert,
  CircleCheck,
  Download,
  ExternalLink,
  RefreshCw,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";

import type {
  ProviderMaintenanceOperation,
  ProviderMaintenanceStatus,
} from "@shared/contracts";
import { StatusAction, StatusItem } from "./status-surface/StatusSurface";
import { IconButton, LoadingMark } from "./ui";

const DISMISSED_UPDATES_KEY = "inertia:provider-updates-dismissed:v1";
const DISMISSED_OPERATIONS_KEY =
  "inertia:provider-maintenance-operations-dismissed:v1";
const MAX_DISMISSED_OPERATIONS = 64;

type DismissedUpdates = Partial<Record<string, string>>;

function readDismissedUpdates(): DismissedUpdates {
  if (typeof window === "undefined") return {};
  try {
    const value = JSON.parse(
      window.localStorage.getItem(DISMISSED_UPDATES_KEY) ?? "{}",
    ) as unknown;
    return value && typeof value === "object"
      ? value as DismissedUpdates
      : {};
  } catch {
    return {};
  }
}

function readDismissedOperations(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const value = JSON.parse(
      window.sessionStorage.getItem(DISMISSED_OPERATIONS_KEY) ?? "[]",
    ) as unknown;
    return new Set(
      Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === "string")
          .slice(-MAX_DISMISSED_OPERATIONS)
        : [],
    );
  } catch {
    return new Set();
  }
}

function saveDismissedOperations(operationIds: ReadonlySet<string>): void {
  try {
    window.sessionStorage.setItem(
      DISMISSED_OPERATIONS_KEY,
      JSON.stringify([...operationIds].slice(-MAX_DISMISSED_OPERATIONS)),
    );
  } catch {
    // A dismissal may remain component-local when session storage is unavailable.
  }
}

export function shouldShowProviderMaintenanceNotice({
  operation,
  updateAvailable,
  updateDismissed,
  operationDismissed,
  managedActionAvailable = false,
}: {
  operation: ProviderMaintenanceOperation | null;
  updateAvailable: boolean;
  updateDismissed: boolean;
  operationDismissed: boolean;
  managedActionAvailable?: boolean;
}): boolean {
  const activeOperation = operation?.status === "queued"
    || operation?.status === "running";
  if (activeOperation) return true;
  if (operation && !operationDismissed) return true;
  if (operation) return updateAvailable && !updateDismissed;
  return (updateAvailable || managedActionAvailable) && !updateDismissed;
}

function operationLabel(operation: ProviderMaintenanceOperation): string {
  switch (operation.status) {
    case "queued": return "Update queued";
    case "running": return "Updating";
    case "succeeded": return operation.afterVersion
      ? `Updated to ${operation.afterVersion}`
      : "Update completed";
    case "unchanged": return "Version unchanged";
    case "failed": return "Update failed";
    case "cancelled": return "Update cancelled";
  }
}

export interface ProviderMaintenanceNoticeProps {
  providerLabel: string;
  status: ProviderMaintenanceStatus | null;
  operation: ProviderMaintenanceOperation | null;
  disabled?: boolean;
  dismissible?: boolean;
  showManagedUpdateAction?: boolean;
  showStatus?: boolean;
  onRefresh: () => Promise<void>;
  onUpdate: () => Promise<void>;
  onCancel: (operationId: string) => Promise<void>;
  onOpenInstructions: (url: string) => void;
}

export function ProviderMaintenanceNotice({
  providerLabel,
  status,
  operation,
  disabled = false,
  dismissible = true,
  showManagedUpdateAction = false,
  showStatus = false,
  onRefresh,
  onUpdate,
  onCancel,
  onOpenInstructions,
}: ProviderMaintenanceNoticeProps): React.JSX.Element | null {
  const [dismissed, setDismissed] = useState(readDismissedUpdates);
  const [dismissedOperations, setDismissedOperations] = useState(
    readDismissedOperations,
  );
  const [requestError, setRequestError] = useState<string | null>(null);
  const activeOperation = operation?.status === "queued"
    || operation?.status === "running";
  const updateVersion = status?.latestVersion ?? "available";
  const updateAvailable = status?.versionStatus === "update-available";
  const managedActionAvailable = Boolean(
    showManagedUpdateAction
    && status
    && status.installMethod === "provider-managed"
    && status.updateAvailability === "available"
    && status.versionStatus === "unknown",
  );
  const updateDismissed = Boolean(
    dismissible
    && dismissed[status?.providerId ?? ""] === updateVersion,
  );
  const operationDismissed = Boolean(
    dismissible
    && operation
    && !activeOperation
    && dismissedOperations.has(operation.id),
  );
  const displayOperation = operationDismissed && updateAvailable
    ? null
    : operation;
  const visible = (showStatus && status?.versionStatus !== "not-installed") || shouldShowProviderMaintenanceNotice({
    operation,
    updateAvailable,
    updateDismissed,
    operationDismissed,
    managedActionAvailable,
  });

  useEffect(() => {
    setRequestError(null);
  }, [operation?.id, status?.checkedAt]);

  if (!status || !visible) {
    return showStatus ? <p className="provider-maintenance-empty">No updates available.</p> : null;
  }

  const dismiss = (): void => {
    if (displayOperation && !activeOperation) {
      const next = new Set(dismissedOperations).add(displayOperation.id);
      setDismissedOperations(next);
      saveDismissedOperations(next);
      return;
    }
    const next = {
      ...dismissed,
      [status.providerId]: updateVersion,
    };
    setDismissed(next);
    try {
      window.localStorage.setItem(DISMISSED_UPDATES_KEY, JSON.stringify(next));
    } catch {
      // A dismissal may remain session-only when storage is unavailable.
    }
  };
  const run = async (action: () => Promise<void>): Promise<void> => {
    setRequestError(null);
    try {
      await action();
    } catch (error) {
      setRequestError(
        error instanceof Error ? error.message : "The update action failed.",
      );
    }
  };
  const Icon = activeOperation
    ? LoadingMark
    : displayOperation?.status === "failed"
      ? CircleAlert
      : displayOperation
        ? CircleCheck
        : Download;
  const title = displayOperation
    ? operationLabel(displayOperation)
    : updateAvailable
      ? `${providerLabel} update available`
      : `${providerLabel} maintenance`;
  const detail = requestError
    ?? (displayOperation && !showStatus ? displayOperation.message : null)
    ?? [
      displayOperation?.message,
      status.installedVersion ? `Installed ${status.installedVersion}` : null,
      status.latestVersion ? `Latest ${status.latestVersion}` : null,
      status.message,
    ].filter(Boolean).join(" · ");

  const failed = displayOperation?.status === "failed";
  const action = activeOperation
    ? { label: "Cancel", ActionIcon: null, onClick: () => void run(() => onCancel(operation.id)) }
    : (updateAvailable || managedActionAvailable) && status.updateAvailability === "available"
      ? {
          label: managedActionAvailable ? "Check & update" : "Update",
          ActionIcon: Download,
          onClick: () => {
            if (!window.confirm(
              managedActionAvailable
                ? `Ask ${providerLabel} to check for and install updates using its provider-managed updater?`
                : `Update ${providerLabel} from ${status.installedVersion ?? "the installed version"} to ${status.latestVersion ?? "the latest version"}?`,
            )) return;
            void run(onUpdate);
          },
        }
      : (updateAvailable || showStatus) && status.updateAvailability === "instructions-only"
        ? { label: "Instructions", ActionIcon: ExternalLink, onClick: () => onOpenInstructions(status.instructionsUrl) }
        : !displayOperation && !showStatus
          ? { label: "Check", ActionIcon: RefreshCw, onClick: () => void run(onRefresh) }
          : null;

  if (!showStatus) {
    return (
      <StatusItem
        id={`provider-maintenance:${status.providerId}`}
        kind={failed || requestError !== null ? "notice" : "routine"}
        tone={failed ? "danger" : "neutral"}
        icon={<Icon size={16} aria-hidden="true" />}
        title={title}
        detail={detail || undefined}
        busy={activeOperation}
        attributes={{ "data-provider-maintenance": status.providerId }}
        actions={action && (
          <StatusAction
            emphasis={activeOperation ? "quiet" : "primary"}
            aria-disabled={disabled || undefined}
            onClick={disabled ? undefined : action.onClick}
          >
            {action.label}
          </StatusAction>
        )}
        dismiss={dismissible && !activeOperation
          ? { label: `Dismiss ${providerLabel} update notice`, onDismiss: dismiss }
          : undefined}
      >
        {detail ? <p className="status-panel-text">{detail}</p> : null}
      </StatusItem>
    );
  }

  return (
    <div
      className={`provider-maintenance-notice${activeOperation ? " is-active" : ""}${failed ? " is-failed" : ""}`}
      role={failed ? "alert" : "status"}
      aria-live="polite"
      aria-busy={activeOperation}
    >
      <Icon size={14} aria-hidden="true" />
      <span>
        <strong>{title}</strong>
        {detail && <small>{detail}</small>}
        {!activeOperation
          && status.updateAvailability === "instructions-only"
          && status.manualCommand
          && <code className="provider-maintenance-command">{status.manualCommand}</code>}
      </span>
      <span className="provider-maintenance-actions">
        {action && (
          <button type="button" disabled={disabled} onClick={action.onClick}>
            {action.ActionIcon && <action.ActionIcon size={14} aria-hidden="true" />}
            {action.label}
          </button>
        )}
        {!activeOperation && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => void run(onRefresh)}
          >
            <RefreshCw size={14} aria-hidden="true" />
            Check
          </button>
        )}
        {dismissible && !activeOperation && (
          <IconButton label={`Dismiss ${providerLabel} update notice`} onClick={dismiss}>
            <X size={14} />
          </IconButton>
        )}
      </span>
    </div>
  );
}
