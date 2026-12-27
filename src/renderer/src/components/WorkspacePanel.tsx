import {
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { Check, ChevronDown, Maximize2, Minimize2, Plus, X } from "lucide-react";
import { DelegatedAgentIcon } from "./orchestration/DelegatedAgentIcon";
import { surfaceIcons } from "./workspacePanelIcons";
import { prefetchWorkspaceTool } from "./lazySurfaceLoaders";
import type { WorkspacePanelSurface, WorkspacePanelTab } from "./workspacePanelTypes";
import {
  CLOSE_ACTIVE_PANEL_SURFACE_EVENT,
  delegatedAgentSurfaceId,
  isRightPanelSurface,
  nativeAgentSurfaceRef,
  OPEN_PANEL_SURFACE_CHOOSER_EVENT,
  RIGHT_PANEL_SURFACE_META,
  RIGHT_PANEL_SURFACES,
  surfaceShortcutActionForKey,
  TOGGLE_PANEL_MAXIMIZED_EVENT,
} from "../utils/rightPanelSurfaces";
import {
  delegatedAgentTabLabel,
  delegatedAgentTabView,
  type DelegatedAgentTabShell,
  type DelegatedAgentTabView,
} from "./delegated-agents/delegatedAgentTabs";
import { WorkspacePanelTabMenu, type WorkspacePanelTabMenuItem } from "./WorkspacePanelTabMenu";
import type { NativeAgentRef } from "./native-agents/native-agents-contract";
import { nativeAgentTabView } from "./native-agents/nativeAgentRows";
import type { SubagentTrace } from "@shared/contracts";
import "./delegated-agents/DelegatedAgentTab.css";
import "./WorkspacePanelMaximize.css";
import "./WorkspacePanelSelection.css";
import { IconButton } from "./ui";
import { usePanelTabRow } from "../hooks/usePanelTabRow";
import { groupMoveOrder, usePanelTabSelection } from "../hooks/usePanelTabSelection";
import type { SurfaceAction } from "./WorkspacePanelLauncher";
import { FocusFirstMenuItem } from "./workspace-header/FocusFirstMenuItem";
import { useDismissibleMenu } from "../hooks/useDismissibleMenu";
import { useNativePreviewSuspension } from "../hooks/useNativePreviewSuspension";
import { navigateMenuItems } from "../utils/menuKeyboard";
import {
  nextSidebarNavigationIndex,
  type SidebarNavigationKey,
} from "../utils/sidebarModel";
import { lazySurface } from "./lazySurface";
import { failedMenuItem, failedNotice } from "./surfaceFailure";

export type { WorkspacePanelTab } from "./workspacePanelTypes";

export type WorkspacePanelPresentation = "inline" | "sheet" | "stacked";

export interface WorkspacePanelDelegatedAgents {
  resolve: (childConversationId: string) => DelegatedAgentTabShell | null;
  onActivate: (childConversationId: string, focusComposer: boolean) => void;
  onOpenInMainView: (childConversationId: string) => void;
  canOpenInMainView?: (childConversationId: string) => boolean;
  onPrefetch?: () => void;
}

export interface NativeAgentTabSource {
  trace: SubagentTrace | null;
  view: DelegatedAgentTabView | null;
}

export interface WorkspacePanelNativeAgents {
  resolve: (ref: NativeAgentRef) => NativeAgentTabSource;
  onActivate: (ref: NativeAgentRef) => void;
  onPrefetch?: () => void;
}

export type WorkspacePanelProps = {
  surfaces: readonly WorkspacePanelSurface[];
  activeSurface: WorkspacePanelSurface | null;
  delegatedAgents?: WorkspacePanelDelegatedAgents | null;
  nativeAgents?: WorkspacePanelNativeAgents | null;
  unavailable?: Partial<Record<WorkspacePanelTab, string>>;
  hiddenSurfaces?: readonly WorkspacePanelTab[];
  badges?: Partial<Record<WorkspacePanelTab, number>>;
  activeBackgroundTaskCount?: number;
  presentation?: WorkspacePanelPresentation;
  visible?: boolean;
  children: ReactNode;
  onActivateSurface: (surface: WorkspacePanelTab) => void;
  onOpenSurface: (surface: WorkspacePanelTab) => void;
  onCloseSurface: (surface: WorkspacePanelSurface) => void;
  onMoveSurface?: (surface: WorkspacePanelSurface, toIndex: number) => void;
  onClosePanel?: () => void;
  maximized?: boolean;
  onToggleMaximize?: () => void;
  onSurfacesClosed?: (surfaces: readonly WorkspacePanelSurface[]) => void;
  panelHost?: string;
  navigationKey?: string;
};

function maximizeShortcut(): { keys: string; label: string } {
  return window.inertia?.getPlatform() === "darwin"
    ? { keys: "Meta+Alt+E", label: "⌘⌥E" }
    : { keys: "Control+Alt+E", label: "Ctrl+Alt+E" };
}

const TAB_KEYSHORTCUTS_WITH_MOVE = [
  "Delete",
  "Backspace",
  "Control+Shift+ArrowLeft",
  "Control+Shift+ArrowRight",
  "Meta+Shift+ArrowLeft",
  "Meta+Shift+ArrowRight",
].join(" ");

const NO_HIDDEN_SURFACES: readonly WorkspacePanelTab[] = [];

const loadWorkspacePanelLauncher = () => import("./WorkspacePanelLauncher");
const RightPanelLauncher = lazySurface(async () => ({
  default: (await loadWorkspacePanelLauncher()).RightPanelLauncher,
}), failedNotice("The panel list"));
const AddSurfaceMenuItems = lazySurface(async () => ({
  default: (await loadWorkspacePanelLauncher()).AddSurfaceMenuItems,
}), failedMenuItem("The panel list"));

function surfaceActions(
  unavailable: Partial<Record<WorkspacePanelTab, string>>,
  badges: Partial<Record<WorkspacePanelTab, number>>,
  activeBackgroundTaskCount: number,
  hiddenSurfaces: readonly WorkspacePanelTab[],
): SurfaceAction[] {
  return RIGHT_PANEL_SURFACES.filter((surface) => !hiddenSurfaces.includes(surface)).map((surface) => ({
    surface,
    ...RIGHT_PANEL_SURFACE_META[surface],
    available: !unavailable[surface],
    ...(unavailable[surface] ? { reason: unavailable[surface] } : {}),
    badge: surface === "agents" ? activeBackgroundTaskCount : badges[surface] ?? 0,
  }));
}

export function WorkspacePanel({
  surfaces,
  activeSurface,
  delegatedAgents = null,
  nativeAgents = null,
  unavailable = {},
  hiddenSurfaces = NO_HIDDEN_SURFACES,
  badges = {},
  activeBackgroundTaskCount = 0,
  presentation = "inline",
  visible = true,
  children,
  onActivateSurface,
  onOpenSurface,
  onCloseSurface,
  onMoveSurface,
  onClosePanel,
  maximized = false,
  onToggleMaximize,
  onSurfacesClosed,
  panelHost,
  navigationKey = "",
}: WorkspacePanelProps): React.JSX.Element {
  const panelId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const visibleSurfaces = surfaces.filter((surface) => isRightPanelSurface(surface)
    ? !unavailable[surface] && !hiddenSurfaces.includes(surface)
    : (delegatedAgents !== null && delegatedAgentSurfaceId(surface) !== null)
      || (nativeAgents !== null && nativeAgentSurfaceRef(surface) !== null));
  const agentViews = new Map<string, DelegatedAgentTabView>();
  const agentView = (surface: WorkspacePanelSurface): DelegatedAgentTabView | null => {
    const known = agentViews.get(surface);
    if (known) return known;
    const childId = delegatedAgentSurfaceId(surface);
    const nativeRef = childId ? null : nativeAgentSurfaceRef(surface);
    if (!childId && !nativeRef) return null;
    const native = nativeRef ? nativeAgents?.resolve(nativeRef) ?? null : null;
    const view = nativeRef
      ? native?.view ?? nativeAgentTabView(native?.trace ?? null)
      : delegatedAgentTabView(delegatedAgents?.resolve(childId!) ?? null);
    agentViews.set(surface, view);
    return view;
  };
  const surfaceLabel = (surface: WorkspacePanelSurface): string =>
    isRightPanelSurface(surface) ? RIGHT_PANEL_SURFACE_META[surface].label : agentView(surface)?.title ?? "Agent";
  const surfaceIcon = (surface: WorkspacePanelSurface): React.JSX.Element => {
    if (isRightPanelSurface(surface)) return surfaceIcons[surface];
    const agent = agentView(surface);
    return (
      <span className="delegated-agent-tab-icon" aria-hidden="true">
        <DelegatedAgentIcon providerId={agent?.providerId ?? ""} size={14} />
        <span
          className="delegated-agent-tab-dot"
          data-agent-status={agent?.status ?? "idle"}
          data-waiting-for={agent?.waitingFor ?? undefined}
        />
      </span>
    );
  };
  const prefetchSurface = (surface: WorkspacePanelSurface): void => {
    if (isRightPanelSurface(surface)) prefetchWorkspaceTool(surface);
    else if (nativeAgentSurfaceRef(surface)) nativeAgents?.onPrefetch?.();
    else delegatedAgents?.onPrefetch?.();
  };
  const activateSurface = (surface: WorkspacePanelSurface, focusComposer = false): void => {
    rangeSelection.clear();
    const childId = delegatedAgentSurfaceId(surface);
    const nativeRef = nativeAgentSurfaceRef(surface);
    if (childId) delegatedAgents?.onActivate(childId, focusComposer);
    else if (nativeRef) nativeAgents?.onActivate(nativeRef);
    else if (isRightPanelSurface(surface)) onActivateSurface(surface);
  };
  const selected = activeSurface && visibleSurfaces.includes(activeSurface)
    ? activeSurface
    : null;
  const rangeSelection = usePanelTabSelection(visibleSurfaces, selected, visible, panelHost);
  const groupSelected = rangeSelection.selected.length > 1 ? rangeSelection.selected : [];
  const actions = surfaceActions(unavailable, badges, activeBackgroundTaskCount, hiddenSurfaces);
  const [moveAnnouncement, setMoveAnnouncement] = useState("");
  const moveSurface = (surface: WorkspacePanelSurface, toIndex: number): void => {
    const position = Math.min(Math.max(toIndex, 0), visibleSurfaces.length - 1);
    const target = visibleSurfaces[position];
    if (!target || !onMoveSurface) return;
    if (groupSelected.includes(surface)) {
      groupMoveOrder(surfaces, visibleSurfaces, surface, position, groupSelected)
        .forEach((entry, index) => onMoveSurface(entry, index));
      setMoveAnnouncement(`${groupSelected.length} tabs moved to position ${position + 1} of ${visibleSurfaces.length}`);
      return;
    }
    rangeSelection.clear();
    onMoveSurface(surface, surfaces.indexOf(target));
    setMoveAnnouncement(`${surfaceLabel(surface)} moved to position ${position + 1} of ${visibleSurfaces.length}`);
  };
  const tabRow = usePanelTabRow({
    keys: visibleSurfaces,
    activeKey: selected,
    ...(onMoveSurface ? { onMove: moveSurface } : {}),
  });
  const { menu, toggleMenu, dismissMenu, setMenuTrigger, setMenuPopover } =
    useDismissibleMenu<"add" | "tabs" | "tab">();
  const [tabMenu, setTabMenu] = useState<{ surface: WorkspacePanelSurface; top: number; left: number } | null>(null);
  useNativePreviewSuspension(menu !== null);
  const animationGateRef = useRef<{ key: string; visible: boolean; selected: boolean } | null>(null);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const previous = animationGateRef.current;
    animationGateRef.current = { key: navigationKey, visible, selected: selected !== null };
    if (!panel) return;
    if (!previous || previous.key !== navigationKey) {
      panel.dataset.panelAnimations = "false";
      return;
    }
    if ((visible && !previous.visible) || (selected !== null && !previous.selected)) {
      panel.dataset.panelAnimations = "true";
    }
  }, [navigationKey, selected, visible]);
  const wasVisibleRef = useRef(visible);
  useLayoutEffect(() => {
    const opened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!opened || selected) return;
    const frame = window.requestAnimationFrame(() => {
      document.removeEventListener("focusin", cancelOpeningFocus);
      const active = document.activeElement;
      if (active && active !== document.body && !active.closest("[data-panel-layout-controls]")) return;
      panelRef.current
        ?.querySelector<HTMLElement>(".workspace-panel-launcher")
        ?.focus({ preventScroll: true });
    });
    // A newer focus choice supersedes opening focus, even if it returns to the opener.
    const cancelOpeningFocus = () => window.cancelAnimationFrame(frame);
    document.addEventListener("focusin", cancelOpeningFocus, { once: true });
    return () => {
      document.removeEventListener("focusin", cancelOpeningFocus);
      window.cancelAnimationFrame(frame);
    };
  }, [selected, visible]);

  const closeActiveRef = useRef<() => boolean>(() => false);
  const openChooserRef = useRef<() => boolean>(() => false);
  const toggleMaximizeRef = useRef<() => boolean>(() => false);
  useLayoutEffect(() => {
    closeActiveRef.current = () => {
      if (!visible || !selected) return false;
      if (groupSelected.length > 0) {
        closeSurfaces(groupSelected, Boolean(panelRef.current?.contains(document.activeElement)));
        rangeSelection.clear();
        return true;
      }
      closeSurface(selected, Boolean(panelRef.current?.contains(document.activeElement)));
      return true;
    };
    toggleMaximizeRef.current = () => {
      if (!visible || !onToggleMaximize) return false;
      onToggleMaximize();
      return true;
    };
    openChooserRef.current = () => {
      if (!visible) return false;
      if (selected) {
        // Focus the trigger first so the menu moves focus to its first item.
        panelRef.current?.querySelector<HTMLElement>(".workspace-panel-add")?.focus();
        if (menu !== "add") toggleMenu("add");
        return true;
      }
      focusLauncher();
      return true;
    };
  });
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const handleClose = (event: Event): void => {
      if (closeActiveRef.current()) event.preventDefault();
    };
    const handleChooser = (event: Event): void => {
      if (openChooserRef.current()) event.preventDefault();
    };
    const handleMaximize = (event: Event): void => {
      if (toggleMaximizeRef.current()) event.preventDefault();
    };
    panel.addEventListener(CLOSE_ACTIVE_PANEL_SURFACE_EVENT, handleClose);
    panel.addEventListener(OPEN_PANEL_SURFACE_CHOOSER_EVENT, handleChooser);
    panel.addEventListener(TOGGLE_PANEL_MAXIMIZED_EVENT, handleMaximize);
    return () => {
      panel.removeEventListener(CLOSE_ACTIVE_PANEL_SURFACE_EVENT, handleClose);
      panel.removeEventListener(OPEN_PANEL_SURFACE_CHOOSER_EVENT, handleChooser);
      panel.removeEventListener(TOGGLE_PANEL_MAXIMIZED_EVENT, handleMaximize);
    };
  }, []);

  const focusLauncher = (): void => {
    let attempts = 0;
    const focus = (): void => {
      // The lazy launcher replaces a non-focusable placeholder once it loads.
      const launcher = panelRef.current?.querySelector<HTMLElement>(".workspace-panel-launcher[tabindex]");
      if (launcher) {
        launcher.focus({ preventScroll: true });
        return;
      }
      attempts += 1;
      if (attempts < 30) window.requestAnimationFrame(focus);
    };
    focus();
  };

  const focusTab = (surface: WorkspacePanelSurface): void => {
    window.requestAnimationFrame(() => {
      panelRef.current
        ?.querySelector<HTMLElement>(`[data-workspace-tab="${surface}"]`)
        ?.focus();
    });
  };

  const openSurface = (surface: WorkspacePanelTab): void => {
    dismissMenu("context-change");
    onOpenSurface(surface);
    focusTab(surface);
  };

  const closeSurface = (surface: WorkspacePanelSurface, keyboard: boolean): void => {
    const index = visibleSurfaces.indexOf(surface);
    onCloseSurface(surface);
    onSurfacesClosed?.([surface]);
    if (!keyboard) return;
    const remaining = visibleSurfaces.filter((entry) => entry !== surface);
    const fallback = remaining[Math.min(index, remaining.length - 1)];
    if (fallback) focusTab(fallback);
    else {
      window.requestAnimationFrame(() => {
        const launcher = panelRef.current?.querySelector<HTMLElement>(".workspace-panel-launcher");
        if (launcher && !panelRef.current?.hidden) {
          launcher.focus();
          return;
        }
        focusPanelFallback();
      });
    }
  };

  const focusPanelFallback = (): void => {
    const pane = panelRef.current?.closest<HTMLElement>("[data-split-pane-owner]");
    const target = pane
      ? pane.querySelector<HTMLElement>("[data-split-tools-toggle]")
        ?? pane.querySelector<HTMLElement>("textarea[aria-label=Message]")
      : document.querySelector<HTMLElement>("[data-panel-layout-controls] [data-right-panel-toggle]")
        ?? document.querySelector<HTMLElement>(".workspace-chat-column textarea[aria-label=Message]");
    target?.focus({ preventScroll: true });
  };

  const closeSurfaces = (targets: readonly WorkspacePanelSurface[], keyboard: boolean): void => {
    const firstIndex = Math.min(...targets.map((target) => visibleSurfaces.indexOf(target)));
    for (const target of targets) onCloseSurface(target);
    onSurfacesClosed?.(targets);
    if (!keyboard) return;
    const remaining = visibleSurfaces.filter((entry) => !targets.includes(entry));
    const fallback = remaining[Math.min(Math.max(firstIndex, 0), remaining.length - 1)];
    if (fallback) {
      focusTab(fallback);
      return;
    }
    window.requestAnimationFrame(focusPanelFallback);
  };

  const openTabMenu = (surface: WorkspacePanelSurface, anchor: { x: number; y: number }): void => {
    const panel = panelRef.current;
    const trigger = panel?.querySelector<HTMLButtonElement>(`[data-workspace-tab="${surface}"]`) ?? null;
    if (!panel || !trigger) return;
    const bounds = panel.getBoundingClientRect();
    setMenuTrigger("tab", trigger);
    setTabMenu({
      surface,
      top: Math.max(0, anchor.y - bounds.top),
      left: Math.max(8, Math.min(anchor.x - bounds.left, bounds.width - 228)),
    });
    if (menu !== "tab") toggleMenu("tab");
  };

  const tabMenuItems = (surface: WorkspacePanelSurface): WorkspacePanelTabMenuItem[] => {
    const index = visibleSurfaces.indexOf(surface);
    const others = visibleSurfaces.filter((entry) => entry !== surface);
    const toRight = visibleSurfaces.slice(index + 1);
    const childId = delegatedAgentSurfaceId(surface);
    const select = (action: () => void) => () => {
      dismissMenu("context-change");
      action();
    };
    return [
      ...(childId && delegatedAgents ? [{
        label: "Open in main view",
        disabled: delegatedAgents.canOpenInMainView ? !delegatedAgents.canOpenInMainView(childId) : false,
        onSelect: select(() => delegatedAgents.onOpenInMainView(childId)),
      }] : []),
      groupSelected.includes(surface)
        ? {
          label: "Close selected tabs",
          onSelect: select(() => {
            closeSurfaces(groupSelected, true);
            rangeSelection.clear();
          }),
        }
        : { label: "Close", onSelect: select(() => closeSurface(surface, true)) },
      { label: "Close others", disabled: others.length === 0, onSelect: select(() => closeSurfaces(others, true)) },
      { label: "Close to the right", disabled: toRight.length === 0, onSelect: select(() => closeSurfaces(toRight, true)) },
      { label: "Close all", onSelect: select(() => closeSurfaces(visibleSurfaces, true)) },
    ];
  };

  const handleTabKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    surface: WorkspacePanelSurface,
  ): void => {
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      closeSurface(surface, true);
      return;
    }
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      const box = event.currentTarget.getBoundingClientRect();
      openTabMenu(surface, { x: box.left, y: box.bottom });
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const currentIndex = visibleSurfaces.indexOf(surface);
    if (currentIndex < 0) return;
    event.preventDefault();
    if ((event.metaKey || event.ctrlKey) && event.shiftKey) {
      const toIndex = currentIndex + (event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0);
      if (onMoveSurface && toIndex !== currentIndex && toIndex >= 0 && toIndex < visibleSurfaces.length) {
        moveSurface(surface, toIndex);
        focusTab(surface);
      }
      return;
    }
    const key = (event.key === "ArrowLeft"
      ? "ArrowUp"
      : event.key === "ArrowRight" ? "ArrowDown" : event.key
    ) as SidebarNavigationKey;
    const nextSurface = visibleSurfaces[
      nextSidebarNavigationIndex(currentIndex, key, visibleSurfaces.length)
    ];
    if (nextSurface) {
      activateSurface(nextSurface);
      focusTab(nextSurface);
    }
  };

  const handleAddMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const action = surfaceShortcutActionForKey(actions, event.nativeEvent);
    if (action) {
      event.preventDefault();
      event.stopPropagation();
      openSurface(action.surface);
      return;
    }
    navigateMenuItems(event);
  };

  return (
    <aside
      ref={panelRef}
      className={`workspace-panel is-${presentation}${maximized ? " is-maximized" : ""}`}
      aria-label="Workspace tools"
      data-active-workspace-tool={selected ?? "launcher"}
      data-panel-host={panelHost}
      hidden={!visible}
      onKeyDown={(event) => {
        if (
          presentation === "sheet"
          && event.key === "Escape"
          && !event.defaultPrevented
          && onClosePanel
        ) {
          event.preventDefault();
          onClosePanel();
          window.requestAnimationFrame(focusPanelFallback);
        }
      }}
    >
      <div className="window-drag-strip drag-region" aria-hidden="true" />
      <header className="workspace-panel-tabs drag-region">
        {visibleSurfaces.length > 0 && (
          <div
            className="panel-tab-row workspace-panel-tablist no-drag"
            role="tablist"
            aria-label="Panel surfaces"
            {...tabRow.listHandlers}
            onKeyDownCapture={(event) => {
              if (event.key !== "Escape" || groupSelected.length === 0) return;
              event.preventDefault();
              event.stopPropagation();
              rangeSelection.clear();
            }}
          >
            {tabRow.order.map((surface) => {
              const label = surfaceLabel(surface);
              const agent = agentView(surface);
              const active = surface === selected;
              const badge = surface === "agents" ? activeBackgroundTaskCount : isRightPanelSurface(surface) ? badges[surface] ?? 0 : 0;
              const rovingTab = active || (!selected && surface === visibleSurfaces[0]);
              return (
                <div
                  key={surface}
                  className={`panel-tab workspace-panel-tab${agent ? " is-delegated-agent" : ""}${active ? " is-active" : ""}${tabRow.draggingKey === surface ? " is-dragging" : ""}`}
                  data-tab-key={surface}
                  data-range-selected={groupSelected.includes(surface) || undefined}
                  onPointerDown={(event) => tabRow.startPointer(event, surface)}
                  onMouseDown={(event) => {
                    if (event.button === 1) event.preventDefault();
                  }}
                  onMouseUp={(event) => {
                    if (event.button === 1) event.preventDefault();
                  }}
                  onAuxClick={(event) => {
                    if (event.button !== 1) return;
                    event.preventDefault();
                    event.stopPropagation();
                    closeSurface(surface, false);
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    openTabMenu(surface, { x: event.clientX, y: event.clientY });
                  }}
                >
                  <button
                    type="button"
                    role="tab"
                    id={`${panelId}-tab-${surface}`}
                    aria-label={agent
                      ? delegatedAgentTabLabel(agent)
                      : badge === 0
                      ? label
                      : surface === "agents"
                        ? `${label}, ${badge} active`
                        : `${label} ${badge}`}
                    aria-selected={active}
                    aria-controls={`${panelId}-content`}
                    aria-keyshortcuts={onMoveSurface ? TAB_KEYSHORTCUTS_WITH_MOVE : "Delete Backspace"}
                    data-workspace-tab={surface}
                    tabIndex={rovingTab ? 0 : -1}
                    title={agent ? label : undefined}
                    onFocus={() => prefetchSurface(surface)}
                    onPointerEnter={() => prefetchSurface(surface)}
                    onKeyDown={(event) => handleTabKeyDown(event, surface)}
                    aria-description={groupSelected.includes(surface) ? "Selected" : undefined}
                    onClick={(event) => {
                      if (event.shiftKey && selected) rangeSelection.extend(surface);
                      else activateSurface(surface, true);
                    }}
                  >
                    {surfaceIcon(surface)}
                    <span className="panel-tab-label" data-text={label}>{label}</span>
                    {badge > 0 && <span className="workspace-panel-badge" aria-hidden="true">{badge}</span>}
                  </button>
                  <IconButton
                    className="panel-tab-close workspace-panel-tab-close"
                    label={`Close ${label}`}
                    data-tab-close=""
                    tabIndex={rovingTab ? 0 : -1}
                    onClick={(event) => closeSurface(surface, event.detail === 0)}
                  >
                    <X size={14} aria-hidden="true" />
                  </IconButton>
                </div>
              );
            })}
          </div>
        )}
        {visibleSurfaces.length > 0 && (
          <div className="workspace-panel-overflow-anchor no-drag">
            <IconButton
              ref={(node) => setMenuTrigger("tabs", node)}
              className="workspace-panel-overflow"
              label="All tabs"
              aria-haspopup="menu"
              aria-expanded={menu === "tabs"}
              aria-controls={`${panelId}-tabs-menu`}
              onClick={() => toggleMenu("tabs")}
            >
              <ChevronDown size={14} aria-hidden="true" />
            </IconButton>
            {menu === "tabs" && (
              <div
                ref={(node) => setMenuPopover("tabs", node)}
                id={`${panelId}-tabs-menu`}
                className="header-popover workspace-panel-add-menu"
                role="menu"
                aria-label="Panel tabs"
                onKeyDown={(event) => navigateMenuItems(event, '[role="menuitem"]')}
              >
                {visibleSurfaces.map((surface) => (
                  <button
                    type="button"
                    role="menuitem"
                    key={surface}
                    aria-current={surface === selected || undefined}
                    onClick={() => {
                      dismissMenu("selection");
                      activateSurface(surface, true);
                    }}
                  >
                    {surfaceIcon(surface)}
                    <span>{surfaceLabel(surface)}</span>
                    {surface === selected && <Check size={14} aria-hidden="true" />}
                  </button>
                ))}
                <FocusFirstMenuItem menuId={`${panelId}-tabs-menu`} />
              </div>
            )}
          </div>
        )}
        <div className="workspace-panel-add-anchor no-drag">
          <IconButton
            ref={(node) => setMenuTrigger("add", node)}
            className="workspace-panel-add"
            label="Add panel surface"
            aria-haspopup="menu"
            aria-expanded={menu === "add"}
            aria-controls={`${panelId}-add-menu`}
            onFocus={() => void loadWorkspacePanelLauncher()}
            onPointerEnter={() => void loadWorkspacePanelLauncher()}
            onClick={() => toggleMenu("add")}
          >
            <Plus size={14} aria-hidden="true" />
          </IconButton>
          {menu === "add" && (
            <div
              ref={(node) => setMenuPopover("add", node)}
              id={`${panelId}-add-menu`}
              className="header-popover workspace-panel-add-menu"
              role="menu"
              aria-label="Add panel surface"
              onKeyDownCapture={handleAddMenuKeyDown}
            >
              <Suspense fallback={<p className="header-menu-hint-text" role="status">Loading…</p>}>
                <AddSurfaceMenuItems actions={actions} openSurfaces={visibleSurfaces.filter(isRightPanelSurface)} onOpen={openSurface} />
                <FocusFirstMenuItem menuId={`${panelId}-add-menu`} />
              </Suspense>
            </div>
          )}
        </div>
        {onToggleMaximize && (
          <IconButton
            className="workspace-panel-maximize no-drag"
            label={maximized ? "Restore panel size" : "Maximize panel"}
            aria-pressed={maximized}
            aria-keyshortcuts={maximizeShortcut().keys}
            shortcut={maximizeShortcut().label}
            onClick={onToggleMaximize}
          >
            {maximized ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
          </IconButton>
        )}
        {menu === "tab" && tabMenu && visibleSurfaces.includes(tabMenu.surface) && (
          <WorkspacePanelTabMenu
            id={`${panelId}-tab-menu`}
            label={`${surfaceLabel(tabMenu.surface)} tab`}
            position={tabMenu}
            items={tabMenuItems(tabMenu.surface)}
            setPopover={(node) => setMenuPopover("tab", node)}
          />
        )}
        <p className="visually-hidden" role="status">{moveAnnouncement}</p>
      </header>
      <div className="window-drag-strip workspace-panel-corner-clearance no-drag" aria-hidden="true" />
      {!selected && (
        <Suspense fallback={<div className="workspace-panel-launcher" aria-busy="true" />}>
          <RightPanelLauncher actions={actions} onOpen={openSurface} active={visible} />
        </Suspense>
      )}
      <div
        className="workspace-panel-content"
        id={`${panelId}-content`}
        role="tabpanel"
        hidden={!selected}
        aria-labelledby={selected ? `${panelId}-tab-${selected}` : undefined}
        aria-label={selected ? `${surfaceLabel(selected)} panel` : undefined}
      >
        {children}
      </div>
    </aside>
  );
}
