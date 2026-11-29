import { describe, expect, it, vi } from "vitest";

import { withDelegatedAgentTools } from "../../src/renderer/src/components/delegated-agents/delegatedAgentToolScene";
import type { WorkspaceToolScene } from "../../src/renderer/src/components/WorkspaceScene";
import { readSourceText } from "../helpers/source-text";

const child = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function tools(visible: boolean): WorkspaceToolScene {
  return {
    activeTool: null,
    panel: { surfaces: [`agent:${child}`], activeSurface: null, visible },
  } as unknown as WorkspaceToolScene;
}

const agents = { resolve: () => null, onActivate: vi.fn(), onOpenInMainView: vi.fn() };
const pane = { paneOwner: "primary", parentConversationId: "11111111-1111-4111-8111-111111111111", host: {} } as never;

describe("delegated agent tool scene", () => {
  it("selects the active child tab and mounts its pane only while the panel is shown", () => {
    const shown = withDelegatedAgentTools(tools(true), { activeAgentId: child, agents, pane })!;
    expect(shown.panel.activeSurface).toBe(`agent:${child}`);
    expect(shown.panel.delegatedAgents?.resolve).toBe(agents.resolve);
    expect(shown.agentPane).toBeTypeOf("function");
    expect(shown.panel.panelHost).toBe("primary:11111111-1111-4111-8111-111111111111");
    const hidden = withDelegatedAgentTools(tools(false), { activeAgentId: child, agents, pane })!;
    expect(hidden.agentPane).toBeNull();
    expect(withDelegatedAgentTools(tools(true), { activeAgentId: null, agents, pane })!.agentPane).toBeNull();
    const plain = tools(true);
    expect(withDelegatedAgentTools(plain, { activeAgentId: child, agents, pane: null })).toBe(plain);
  });

  it("caps agent tabs at 144 px in every text size and paints them on the panel surface", () => {
    const tab = readSourceText("src/renderer/src/components/delegated-agents/DelegatedAgentTab.css");
    expect(tab).toMatch(/\.panel-tab\.is-delegated-agent \{\s*min-width: calc-size\(max-content, min\(size, 144px\)\);\s*max-width: 144px;/u);
    expect(tab).toMatch(/box-shadow: 0 0 0 1\.5px var\(--surface\)/u);
    expect(tab).not.toMatch(/var\(--bg\)/u);
    const pane = readSourceText("src/renderer/src/components/delegated-agents/DelegatedAgentPane.css");
    expect(pane).toMatch(/\.delegated-agent-pane \{\s*--bg: var\(--surface\);/u);
    expect(pane).toMatch(/\.delegated-agent-pane > \.chat-workspace \{[^}]*background: transparent;/u);
  });
});
