import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ConversationShell, ServerEvent, SubagentTrace } from "../../src/shared/contracts";
import {
  DETACHED_DELEGATION_COMMANDS,
  useDetachedChatDetails,
} from "../../src/renderer/src/components/detached/useDetachedChatDetails";
import { DelegatedAgentOpenerProvider } from "../../src/renderer/src/components/orchestration/delegated-agent-opener";
import { SubagentGroup } from "../../src/renderer/src/components/response-timeline/SubagentGroup";
import { usePaneDelegatedAgents, type PaneDelegatedAgentsInput } from "../../src/renderer/src/hooks/usePaneDelegatedAgents";
import { useNativeAgentPanel, type NativeAgentPanelInput } from "../../src/renderer/src/hooks/useNativeAgentPanel";
import type { OpenNativeAgent } from "../../src/renderer/src/components/native-agents/native-agents-contract";
import { nativeAgentSurface } from "../../src/renderer/src/utils/nativeAgentPanel";
import {
  readClosedPanelTabs,
  rememberClosedPanelTabs,
  reopenClosedPanelTab,
  takePendingReopen,
  type ConversationPresence,
} from "../../src/renderer/src/utils/closedPanelTabs";
import { EMPTY_RIGHT_PANEL_STATE, type RightPanelState } from "../../src/renderer/src/utils/rightPanelSurfaces";
import { takeBackgroundTaskReveal } from "../../src/renderer/src/utils/backgroundTaskReveal";
import { taskTrace, taskTurn } from "./background-task-fixtures";

const parent = "11111111-1111-4111-8111-111111111111";
const delegatedChild = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TRACE = "50000000-0000-4000-8000-000000000001";
const LISTED = "50000000-0000-4000-8000-000000000002";
const conversations = [{ id: parent, delegatedFrom: null }] as ConversationShell[];

const live = taskTrace({ id: TRACE, conversationId: parent, description: "Say hi from Opus", status: "running", isLive: true,
  createdAt: "2030-01-01T00:00:10.000Z" });
const listed = taskTrace({ id: LISTED, conversationId: parent, description: "Older survey", status: "completed", isLive: false,
  progress: null, result: null, createdAt: "2030-01-01T00:00:00.000Z" });

function paneInput(overrides: Partial<PaneDelegatedAgentsInput> = {}) {
  let panel: RightPanelState = EMPTY_RIGHT_PANEL_STATE;
  const updatePanel = vi.fn((update: (current: RightPanelState) => RightPanelState) => { panel = update(panel); });
  const input = {
    paneOwner: "primary",
    parentConversationId: parent,
    layout: { panel: EMPTY_RIGHT_PANEL_STATE, activateSurface: vi.fn(), closeSurface: vi.fn(), updatePanel },
    conversations,
    delegation: null,
    panelAvailable: true,
    visible: true,
    shared: { connection: { status: "online" }, request: vi.fn(async (): Promise<ServerEvent> => ({ type: "request.ok", requestId: "r" })) },
    hostTools: { openTurnDiff: vi.fn(), compareTurnArtifacts: vi.fn(), openTurnFile: vi.fn() },
    openInMainView: vi.fn(() => true),
    nativeSource: { listed: [listed], traces: [live], turns: [taskTurn({ status: "running", conversationId: parent })], loaded: true },
    ...overrides,
  } as unknown as PaneDelegatedAgentsInput;
  return { input, panel: () => panel };
}

beforeEach(() => {
  window.localStorage.clear();
  takePendingReopen(parent);
});

afterEach(() => {
  cleanup();
  takeBackgroundTaskReveal("conversation-1");
  vi.restoreAllMocks();
});

describe("native agents in a chat pane", () => {
  it("hands the card native rows and opens them as side-panel tabs from the card and the transcript opener", () => {
    const { input, panel } = paneInput();
    const hook = renderHook(() => usePaneDelegatedAgents(input));
    const details = hook.result.current.details!;
    expect(details.nativeAgents?.ownerConversationId).toBe(parent);
    expect(details.nativeAgents?.traces.map(({ id, description }) => [id, description])).toEqual([
      [LISTED, "Older survey"],
      [TRACE, "Say hi from Opus"],
    ]);
    expect([...details.nativeAgents!.fullTraceIds]).toEqual([TRACE]);
    expect(details.openNativeAgent).toBe(hook.result.current.opener.openNativeAgent);
    let opened = false;
    act(() => { opened = details.openNativeAgent!({ ownerConversationId: parent, traceId: TRACE }); });
    expect(opened).toBe(true);
    expect(panel()).toMatchObject({ isOpen: true, activeSurfaceId: nativeAgentSurface({ ownerConversationId: parent, traceId: TRACE }) });
    act(() => { details.openNativeAgent!({ ownerConversationId: parent, traceId: TRACE }); });
    expect(panel().surfaces).toHaveLength(1);
  });

  it("puts the active native tab's pane and tab metadata on the tool scene", () => {
    const surface = nativeAgentSurface({ ownerConversationId: parent, traceId: TRACE });
    const panel = { isOpen: true, surfaces: ["changes", surface], activeSurfaceId: surface } as RightPanelState;
    const { input } = paneInput({ layout: { panel, activateSurface: vi.fn(), closeSurface: vi.fn(), updatePanel: vi.fn() } } as never);
    const hook = renderHook(() => usePaneDelegatedAgents(input));
    const tools = hook.result.current.decorateTools({ panel: { surfaces: panel.surfaces, activeSurface: null, visible: true }, agentPane: null } as never)!;
    expect(tools.panel.activeSurface).toBe(surface);
    expect(tools.panel.nativeAgents?.resolve({ ownerConversationId: parent, traceId: TRACE })).toEqual({ trace: live, view: null });
    expect(tools.agentPane).toEqual(expect.any(Function));
    tools.panel.nativeAgents?.onActivate({ ownerConversationId: parent, traceId: TRACE });
    expect(input.layout.activateSurface).toHaveBeenCalledWith(surface);
  });

  it("offers no native opener where the pane has no panel and leaves its tools alone", () => {
    const { input, panel } = paneInput({ panelAvailable: false } as never);
    const hook = renderHook(() => usePaneDelegatedAgents(input));
    expect(hook.result.current.details?.openNativeAgent).toBeUndefined();
    expect(hook.result.current.opener.openNativeAgent).toBeUndefined();
    const tools = { panel: { surfaces: [], activeSurface: null, visible: true }, agentPane: null } as never;
    expect(hook.result.current.decorateTools(tools)).toBe(tools);
    expect(panel()).toBe(EMPTY_RIGHT_PANEL_STATE);
  });

  it("reopens a closed native tab in the pane showing its chat", async () => {
    const { input, panel } = paneInput();
    renderHook(() => usePaneDelegatedAgents(input));
    const surface = nativeAgentSurface({ ownerConversationId: parent, traceId: TRACE });
    rememberClosedPanelTabs(parent, [surface]);
    const reopened = await reopenClosedPanelTab({
      snapshotReady: true,
      known: (id) => id === parent ? "live" : null,
      read: vi.fn(async (): Promise<ConversationPresence> => "unknown"),
      navigate: vi.fn(() => true),
    });
    expect(reopened).toBe(true);
    expect(panel().activeSurfaceId).toBe(surface);
    expect(readClosedPanelTabs()).toEqual([]);
  });

  it("drops a closed grandchild tab whose owning chat was deleted", async () => {
    const surface = nativeAgentSurface({ ownerConversationId: delegatedChild, traceId: TRACE });
    rememberClosedPanelTabs(parent, [surface]);
    const read = vi.fn(async (): Promise<ConversationPresence> => "deleted");
    expect(await reopenClosedPanelTab({ snapshotReady: true, known: (id) => id === parent ? "live" : null, read, navigate: vi.fn(() => true) })).toBe(false);
    expect(read).toHaveBeenCalledWith(delegatedChild);
    expect(readClosedPanelTabs()).toEqual([]);
  });

  it("opens a grandchild in the host panel and names its tab once its pane describes it", () => {
    let panel: RightPanelState = EMPTY_RIGHT_PANEL_STATE;
    const ref = { ownerConversationId: delegatedChild, traceId: TRACE };
    const input = (): NativeAgentPanelInput => ({
      hostConversationId: parent, listed: [], traces: [], turns: [], loaded: true,
      layout: { panel, activateSurface: vi.fn(), updatePanel: (update) => { panel = update(panel); } },
      panelAvailable: true, visible: true, request: vi.fn(), openConversation: null, foreign: null,
    });
    const hook = renderHook(() => useNativeAgentPanel(input()));
    const scene = () => hook.result.current.decorateTools({ panel: { surfaces: panel.surfaces, activeSurface: null, visible: true }, agentPane: null } as never)!;
    expect(scene().panel.nativeAgents!.resolve(ref)).toEqual({ trace: null, view: null });
    act(() => { expect(hook.result.current.open?.(ref)).toBe(true); });
    hook.rerender();
    expect(panel.activeSurfaceId).toBe(nativeAgentSurface(ref));
    const pane = scene().agentPane!(undefined) as { props: { agent: typeof ref; host: { get: () => { describe: (r: typeof ref, view: unknown) => void } } } };
    expect(pane.props.agent).toEqual(ref);
    act(() => pane.props.host.get().describe(ref, { title: "Check the spelling", providerId: "claude", status: "running", waitingFor: null, state: "running" }));
    expect(scene().panel.nativeAgents!.resolve(ref)).toMatchObject({ trace: null, view: { title: "Check the spelling", state: "running" } });
  });
});

describe("native agents in a detached chat window", () => {
  it("lets the window open its own native agents and stop them", () => {
    const open = vi.fn<OpenNativeAgent>(() => true);
    const source = { ownerConversationId: parent, traces: [live], fullTraceIds: new Set([TRACE]), turns: [] };
    const hook = renderHook(() => useDetachedChatDetails(conversations, null, vi.fn(), vi.fn(), [], { source, open }));
    expect(hook.result.current.details?.nativeAgents).toBe(source);
    expect(hook.result.current.details?.openNativeAgent).toBe(open);
    expect(hook.result.current.opener.openNativeAgent).toBe(open);
    expect(DETACHED_DELEGATION_COMMANDS).toEqual(expect.arrayContaining(["agent.subagent.stop", "observed-child.read"]));
  });
});

describe("transcript subagent rows", () => {
  const agent = taskTrace({ id: TRACE, conversationId: "conversation-1", providerName: "Explorer", status: "running", isLive: true }) satisfies SubagentTrace;
  const command = taskTrace({ id: "cmd", conversationId: "conversation-1", taskKind: "shell", command: "npm test", description: "Run tests",
    status: "running", isLive: true, background: true });

  it("opens an agent in the side panel and keeps background commands in Background tasks", () => {
    const openNativeAgent = vi.fn<OpenNativeAgent>(() => true);
    const onOpenSurface = vi.fn();
    render(
      <DelegatedAgentOpenerProvider value={null} openNativeAgent={openNativeAgent}>
        <SubagentGroup conversationId="conversation-1" turnId="turn-1" subagents={[agent, command]} onOpenSurface={onOpenSurface} />
      </DelegatedAgentOpenerProvider>,
    );
    fireEvent.click(document.querySelector<HTMLButtonElement>(".subagent-group-row")!);
    fireEvent.click(screen.getByRole("button", { name: /^Open .* in side panel, /u }));
    expect(openNativeAgent).toHaveBeenCalledWith({ ownerConversationId: "conversation-1", traceId: TRACE });
    expect(onOpenSurface).not.toHaveBeenCalled();
    const background = screen.getByRole("button", { name: /^Open .* in Background tasks, /u });
    expect(background).toHaveAttribute("data-background-task-origin", "");
    fireEvent.click(background);
    expect(onOpenSurface).toHaveBeenCalledWith("agents");
  });

  it("falls back to Background tasks when the panel refuses the agent", () => {
    const onOpenSurface = vi.fn();
    render(
      <DelegatedAgentOpenerProvider value={null} openNativeAgent={() => false}>
        <SubagentGroup conversationId="conversation-1" turnId="turn-1" subagents={[agent]} onOpenSurface={onOpenSurface} />
      </DelegatedAgentOpenerProvider>,
    );
    expect(screen.queryByRole("button", { name: /^1 subagent, /u })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /in side panel/u }));
    expect(onOpenSurface).toHaveBeenCalledWith("agents");
  });

  it("opens an agent in the side panel even where the transcript has no Background tasks", () => {
    const openNativeAgent = vi.fn<OpenNativeAgent>(() => true);
    render(
      <DelegatedAgentOpenerProvider value={null} openNativeAgent={openNativeAgent}>
        <SubagentGroup conversationId="conversation-1" turnId="turn-1" subagents={[agent]} />
      </DelegatedAgentOpenerProvider>,
    );
    expect(screen.queryByRole("button", { name: /^1 subagent, /u })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /in side panel/u }));
    expect(openNativeAgent).toHaveBeenCalledOnce();
  });
});
