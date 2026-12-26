import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  PreviewBounds,
  PreviewPickerSelection,
  PreviewTabState,
} from "@shared/desktop";
import { PREVIEW_ANNOTATION_MAX_COMMENT_CHARS } from "@shared/preview-annotation";
import type {
  BrowserEvidenceSnapshot,
} from "@shared/browser-evidence";
import {
  AGENT_BROWSER_VIEWPORT_SIZES,
  type AgentBrowserViewport,
  type AgentBrowserViewportRequest,
} from "@shared/agent-browser";
import {
  previewNavigationTarget,
  type PreviewNavigationTarget,
} from "@shared/preview-url";
import {
  nativePreviewSuspended,
  NATIVE_PREVIEW_SUSPENSION_CHANGED,
} from "../utils/nativePreviewOverlay";
import {
  registerWorkspacePreviewAddress,
  usePreviewTabCloseFocus,
  type WorkspacePreviewOwner,
} from "../utils/workspacePreviewFocus";
import { ArrowLeft, ArrowRight, Crosshair, ExternalLink, Globe, History, Lock, Plus, RefreshCw, X } from "lucide-react";
import { IconButton, LoadingMark } from "./ui";
import { TooltipButton } from "./TooltipButton";
import { usePanelTabRow } from "../hooks/usePanelTabRow";
import "./PreviewPanel.css";
import { lazySurface } from "./lazySurface";
import { failedNotice } from "./surfaceFailure";

const BrowserEvidenceTimeline = lazySurface(() => import("./BrowserEvidenceTimeline"), failedNotice("Browser evidence"));

export type PreviewPanelProps = {
  owner: WorkspacePreviewOwner;
  contextId?: string;
  url: string;
  loading?: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
  tabs?: PreviewTabState[];
  activeTabId?: string | null;
  evidence?: BrowserEvidenceSnapshot;
  pageFocused?: boolean;
  viewport?: AgentBrowserViewport;
  agentBusy?: boolean;
  pickerActive?: boolean;
  pickerSelection?: PreviewPickerSelection | null;
  onNavigate: (url: string) => void;
  onOpenExternal: (url: string) => void;
  onBack?: () => void;
  onForward?: () => void;
  onReload?: () => void;
  onOpenTab?: () => void;
  onActivateTab?: (tabId: string) => void;
  onCloseTab?: (tabId: string) => void;
  onViewportChange?: (request: AgentBrowserViewportRequest) => void;
  onTogglePicker?: () => void;
  onSubmitPickerComment?: (comment: string) => void;
  onCancelPicker?: () => void;
  onInspectEvidenceImage?: (evidenceId: string) => Promise<boolean>;
  onBoundsChange?: (bounds: PreviewBounds | null) => void;
};

export function safePreviewUrl(
  input: string,
): {
  value: string;
  parsed: URL;
  target: PreviewNavigationTarget["kind"];
} | { error: string } {
  const trimmed = input.trim();
  if (!trimmed) return { error: "Enter a URL to preview." };

  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(trimmed);
  const literalLoopbackWithoutScheme =
    /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(trimmed);
  const candidate = literalLoopbackWithoutScheme
    ? `http://${trimmed}`
    : hasScheme
      ? trimmed
      : `https://${trimmed}`;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { error: "Only HTTP and HTTPS addresses can be previewed." };
    }
    if (parsed.username || parsed.password) {
      return { error: "Addresses containing credentials are not supported." };
    }
    const target = previewNavigationTarget(parsed.toString());
    return {
      value: target.url.toString(),
      parsed: target.url,
      target: target.kind,
    };
  } catch (error) {
    return {
      error: error instanceof Error
        ? error.message
        : "Enter a valid HTTP or HTTPS address.",
    };
  }
}

const VIEWPORT_PRESET_OPTIONS = [
  { value: "desktop", label: "Desktop" },
  { value: "tablet", label: "Tablet" },
  { value: "mobile", label: "Mobile" },
] as const;

function viewportSelection(viewport: AgentBrowserViewport | undefined): string {
  if (!viewport || viewport.fit) return "fit";
  const preset = VIEWPORT_PRESET_OPTIONS.find(({ value }) => {
    const size = AGENT_BROWSER_VIEWPORT_SIZES[value];
    return size.width === viewport.width && size.height === viewport.height && size.mobile === viewport.mobile;
  });
  return preset?.value ?? "custom";
}

function previewTabHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function PreviewPanel({
  owner,
  contextId = "",
  url,
  loading = false,
  canGoBack = false,
  canGoForward = false,
  tabs = [],
  activeTabId = null,
  evidence = { revision: 0, entries: [], omitted: false },
  pageFocused = false,
  viewport,
  agentBusy = false,
  pickerActive = false,
  pickerSelection = null,
  onNavigate,
  onOpenExternal,
  onBack,
  onForward,
  onReload,
  onOpenTab,
  onActivateTab,
  onCloseTab,
  onViewportChange,
  onTogglePicker,
  onSubmitPickerComment,
  onCancelPicker,
  onInspectEvidenceImage,
  onBoundsChange,
}: PreviewPanelProps): React.JSX.Element {
  const [draftUrl, setDraftUrl] = useState(url);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [pickerComment, setPickerComment] = useState("");
  const pickerInputRef = useRef<HTMLTextAreaElement>(null);
  const [openEvidenceContextId, setOpenEvidenceContextId] = useState<string | null>(null);
  const evidenceOpen = openEvidenceContextId === contextId;
  const stageRef = useRef<HTMLDivElement>(null);
  const evidenceToggleRef = useRef<HTMLButtonElement>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const addressElementRef = useRef<HTMLInputElement | null>(null);
  const addressRef = useCallback((address: HTMLInputElement | null) => {
    addressElementRef.current = address;
    registerWorkspacePreviewAddress(owner, address);
  }, [owner]);
  const currentLocation = useMemo(() => safePreviewUrl(url), [url]);
  const canPickPage = Boolean(
    url
    && !loading
    && !evidenceOpen
    && currentLocation
    && !("error" in currentLocation)
    && currentLocation.target === "embed",
  );
  const pickerDisabled = agentBusy || !canPickPage;
  const pickerTooltip = agentBusy
    ? "Element picking is unavailable while the agent is controlling this page."
    : !canPickPage
      ? "Open a local preview page to pick an element."
      : pickerActive
        ? "Cancel picking element (Escape)"
        : "Pick element";
  const selectedViewport = viewportSelection(viewport);
  const prepareTabCloseFocus = usePreviewTabCloseFocus(tabs, activeTabId, tabRefs, addressElementRef);
  const tabRow = usePanelTabRow({ keys: tabs.map((tab) => tab.id), activeKey: activeTabId });

  useEffect(() => {
    setDraftUrl(url);
    setValidationError(null);
  }, [url]);

  useEffect(() => {
    if (openEvidenceContextId !== contextId) setOpenEvidenceContextId(null);
  }, [contextId, openEvidenceContextId]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !onBoundsChange) return;
    const update = () => {
      if (nativePreviewSuspended()) {
        onBoundsChange(null);
        return;
      }
      const bounds = stage.getBoundingClientRect();
      onBoundsChange({ x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.round(bounds.width), height: Math.round(bounds.height) });
    };
    const settle = (event: Event) => {
      if (event.target instanceof Node && event.target.contains(stage)) update();
    };
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    window.addEventListener("resize", update);
    window.addEventListener(NATIVE_PREVIEW_SUSPENSION_CHANGED, update);
    document.addEventListener("animationend", settle, true);
    update();
    return () => {
      observer.disconnect();
      document.removeEventListener("animationend", settle, true);
      window.removeEventListener("resize", update);
      window.removeEventListener(NATIVE_PREVIEW_SUSPENSION_CHANGED, update);
      onBoundsChange(null);
    };
  }, [evidenceOpen, onBoundsChange]);

  useEffect(() => {
    setPickerComment("");
    if (pickerSelection) {
      pickerInputRef.current?.focus();
    }
  }, [pickerSelection]);

  useEffect(() => {
    if (!pickerActive || !onTogglePicker) return;
    const cancelOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      (onCancelPicker ?? onTogglePicker)();
    };
    window.addEventListener("keydown", cancelOnEscape);
    return () => window.removeEventListener("keydown", cancelOnEscape);
  }, [onCancelPicker, onTogglePicker, pickerActive]);

  const closeEvidence = useCallback(() => {
    setOpenEvidenceContextId(null);
    // The toggle stays mounted; deferred focus could override newer pane input.
    evidenceToggleRef.current?.focus();
  }, []);

  const moveTabFocus = (
    currentTabId: string,
    key: string,
  ): void => {
    const index = tabs.findIndex((tab) => tab.id === currentTabId);
    if (index < 0 || tabs.length === 0) return;
    const nextIndex = key === "Home"
      ? 0
      : key === "End"
        ? tabs.length - 1
        : key === "ArrowRight"
          ? (index + 1) % tabs.length
          : (index - 1 + tabs.length) % tabs.length;
    const next = tabs[nextIndex];
    if (!next) return;
    onActivateTab?.(next.id);
    tabRefs.current.get(next.id)?.focus();
  };

  const navigate = () => {
    const result = safePreviewUrl(draftUrl);
    if ("error" in result) {
      setValidationError(result.error);
      return;
    }
    setValidationError(null);
    setDraftUrl(result.value);
    if (result.target === "embed") {
      onNavigate(result.value);
    } else {
      onOpenExternal(result.value);
    }
  };

  const openExternal = () => {
    const result = safePreviewUrl(url || draftUrl);
    if ("error" in result) {
      setValidationError(result.error);
      return;
    }
    setValidationError(null);
    onOpenExternal(result.value);
  };

  return (
    <section
      className="preview-panel"
      aria-label="Browser preview"
      aria-busy={loading}
      data-page-focused={pageFocused || undefined}
    >
      {tabs.length > 1 && (
        <div className="preview-tab-strip" aria-label="Inertia Browser pages">
          <div
            className="panel-tab-row preview-tabs"
            role="tablist"
            aria-label="Browser pages"
            {...tabRow.listHandlers}
          >
            {tabs.map((tab) => {
              const title = tab.title || (tab.url ? previewTabHost(tab.url) : "New page");
              return (
                <div
                  key={tab.id}
                  className={`panel-tab preview-tab-shell${tab.id === activeTabId ? " active" : ""}`}
                  data-tab-key={tab.id}
                >
                  <button
                    id={`preview-tab-${owner}-${tab.id}`}
                    ref={(element) => {
                      if (element) tabRefs.current.set(tab.id, element);
                      else tabRefs.current.delete(tab.id);
                    }}
                    type="button"
                    role="tab"
                    aria-selected={tab.id === activeTabId}
                    aria-controls={evidenceOpen ? undefined : `preview-page-${owner}`}
                    tabIndex={tab.id === (activeTabId ?? tabs[0]?.id) ? 0 : -1}
                    className="preview-tab"
                    onClick={() => onActivateTab?.(tab.id)}
                    onKeyDown={(event) => {
                      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
                        event.preventDefault();
                        moveTabFocus(tab.id, event.key);
                      } else if (event.key === "Delete" && onCloseTab) {
                        event.preventDefault();
                        prepareTabCloseFocus(tab.id);
                        onCloseTab(tab.id);
                      }
                    }}
                  >
                    <Globe size={14} aria-hidden="true" />
                    <span className="panel-tab-label" data-text={title}>{title}</span>
                  </button>
                  {onCloseTab && (
                    <IconButton
                      className="panel-tab-close preview-tab-close"
                      label={`Close ${tab.title || "browser page"}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        prepareTabCloseFocus(tab.id);
                        onCloseTab(tab.id);
                      }}
                    >
                      <X size={14} aria-hidden="true" />
                    </IconButton>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      <header className="preview-chrome" data-tooltip-placement="above">
        {onBack && (
          <IconButton label="Go back" onClick={onBack} disabled={!canGoBack}>
            <ArrowLeft size={14} />
          </IconButton>
        )}
        {onForward && (
          <IconButton label="Go forward" onClick={onForward} disabled={!canGoForward}>
            <ArrowRight size={14} />
          </IconButton>
        )}
        {onReload && (
          <IconButton label="Reload preview" onClick={onReload} disabled={!url || loading}>
            <RefreshCw size={14} />
          </IconButton>
        )}
        <form className="preview-address-form" onSubmit={(event) => { event.preventDefault(); navigate(); }}>
          {loading ? (
            <LoadingMark aria-hidden />
          ) : currentLocation && !("error" in currentLocation) && currentLocation.parsed.protocol === "https:" && (
            <Lock size={14} aria-label="Secure HTTPS address" />
          )}
          <input
            ref={addressRef}
            type="text"
            inputMode="url"
            enterKeyHint="go"
            value={draftUrl}
            aria-label="Preview address"
            aria-invalid={Boolean(validationError)}
            aria-describedby={validationError ? "preview-url-error" : undefined}
            placeholder="localhost:3000"
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            onChange={(event) => {
              setDraftUrl(event.currentTarget.value);
              if (validationError) setValidationError(null);
            }}
          />
        </form>
        <IconButton label="Open in system browser" onClick={openExternal} disabled={!url && !draftUrl.trim()}>
          <ExternalLink size={14} />
        </IconButton>
        {onViewportChange && (
          <select
            className="preview-viewport-select"
            aria-label="Viewport"
            value={selectedViewport}
            onChange={(event) => {
              const preset = event.currentTarget.value;
              if (preset === "fit" || preset === "desktop" || preset === "tablet" || preset === "mobile") {
                onViewportChange({ preset });
              }
            }}
          >
            <option value="fit">Fit</option>
            {VIEWPORT_PRESET_OPTIONS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
            {selectedViewport === "custom" && viewport && (
              <option value="custom">{`${viewport.width}×${viewport.height}`}</option>
            )}
          </select>
        )}
        {onTogglePicker && (
          <TooltipButton
            tooltip={pickerTooltip}
            describeTooltip={pickerDisabled || pickerActive}
            className={`preview-picker-toggle${pickerActive ? " is-active" : ""}`}
            aria-label="Pick element"
            aria-pressed={pickerActive}
            disabled={pickerDisabled}
            title={pickerDisabled ? pickerTooltip : undefined}
            onClick={onTogglePicker}
          >
            <Crosshair size={14} aria-hidden="true" />
          </TooltipButton>
        )}
        <TooltipButton
          ref={evidenceToggleRef}
          tooltip="Browser evidence"
          describeTooltip={false}
          className={`preview-evidence-toggle${evidenceOpen ? " is-active" : ""}${evidence.entries.some((entry) => entry.kind === "console-error" || entry.kind === "network-failure") ? " has-failures" : ""}`}
          aria-label={`Evidence ${evidence.entries.length}`}
          aria-expanded={evidenceOpen}
          aria-controls={`browser-evidence-${owner}`}
          onClick={() => {
            if (!evidenceOpen && pickerActive) onTogglePicker?.();
            setOpenEvidenceContextId((current) => (
              current === contextId ? null : contextId
            ));
          }}
        >
          <History size={14} aria-hidden="true" />
        </TooltipButton>
        {onOpenTab && (
          <IconButton label="Open browser page" onClick={onOpenTab} disabled={tabs.length >= 8}>
            <Plus size={14} />
          </IconButton>
        )}
      </header>

      {validationError && <p className="preview-address-error" id="preview-url-error" role="alert">{validationError}</p>}

      {pickerSelection && !evidenceOpen && (
        <div className="preview-picker-comment" role="dialog" aria-label="Comment on selected element">
          <div className="preview-picker-comment-header">
            <span className="preview-picker-comment-target" title={pickerSelection.selector}>{pickerSelection.label}</span>
            <IconButton
              label="Cancel element comment"
              onClick={() => (onCancelPicker ?? onTogglePicker)?.()}
            >
              <X size={14} />
            </IconButton>
          </div>
          <form
            className="preview-picker-comment-form"
            onSubmit={(event) => {
              event.preventDefault();
              onSubmitPickerComment?.(pickerComment.trim());
            }}
          >
            <textarea
              ref={pickerInputRef}
              className="preview-picker-comment-input"
              aria-label="Describe the change"
              placeholder="Describe the change…"
              maxLength={PREVIEW_ANNOTATION_MAX_COMMENT_CHARS}
              rows={2}
              value={pickerComment}
              onChange={(event) => setPickerComment(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.stopPropagation();
                  (onCancelPicker ?? onTogglePicker)?.();
                } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  onSubmitPickerComment?.(pickerComment.trim());
                }
              }}
            />
            <div className="preview-picker-comment-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => (onCancelPicker ?? onTogglePicker)?.()}
              >
                Cancel
              </button>
              <button type="submit" className="primary-button">Attach</button>
            </div>
          </form>
        </div>
      )}

      {evidenceOpen ? (
        <Suspense fallback={null}>
          <BrowserEvidenceTimeline
            key={contextId}
            id={`browser-evidence-${owner}`}
            evidence={evidence}
            inspectImage={onInspectEvidenceImage ?? (async () => false)}
            onClose={closeEvidence}
          />
        </Suspense>
      ) : (
        <div
          className="preview-safe-stage"
          id={`preview-page-${owner}`}
          ref={stageRef}
          role="tabpanel"
          aria-labelledby={tabs.length > 1 && activeTabId ? `preview-tab-${owner}-${activeTabId}` : undefined}
          aria-label={tabs.length > 1 && activeTabId ? undefined : "Browser page"}
        >
          {loading ? (
            <div className="panel-loading"><LoadingMark label="Connecting to preview" /><span>Connecting to preview…</span></div>
          ) : currentLocation && !("error" in currentLocation) ? (
            currentLocation.target === "embed" ? null : (
              <div className="panel-empty preview-safe-card">
                <h3>{currentLocation.parsed.origin}</h3>
                <p>This page loads outside the Inertia window.</p>
                <button type="button" className="secondary-button" onClick={openExternal}>
                  Open externally
                </button>
              </div>
            )
          ) : (
            <div className="panel-empty preview-empty">
              <h3>Open a local preview</h3>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
