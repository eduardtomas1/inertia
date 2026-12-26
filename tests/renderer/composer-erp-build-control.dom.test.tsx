import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ComposerErpBuildControl } from "../../src/renderer/src/components/composer/ComposerErpBuildControl";
import {
  ERP_BUILD_CONTROL_FAILED,
  ErpBuildControlContext,
  createErpBuildControlClient,
  type ErpBuildControlClient,
} from "../../src/renderer/src/components/composer/erpBuildControlClient";
import { useComposerMenus } from "../../src/renderer/src/components/composer/useComposerMenus";
import { HtmlRenderRuntimeStatusContext } from "../../src/renderer/src/components/response-timeline/html-render-runtime";
import type { ConnectionStatus } from "../../src/renderer/src/hooks/useInertiaConnection";
import type { Conversation } from "../../src/shared/contracts";
import type { ErpBuildControlState, ErpBuildPolicy } from "../../src/shared/erp-build-policy";

const CONVERSATION = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

type ControlConversation = Pick<Conversation, "id" | "providerId" | "modelSelection" | "accessMode" | "interactionMode">;

function conversation(overrides: Partial<ControlConversation> = {}): ControlConversation {
  return {
    id: CONVERSATION,
    providerId: "codex",
    modelSelection: { harnessId: "codex-app-server" } as Conversation["modelSelection"],
    accessMode: "supervised",
    interactionMode: "build",
    ...overrides,
  };
}

function state(overrides: Partial<ErpBuildControlState> = {}): ErpBuildControlState {
  return { conversationId: CONVERSATION, workspace: "etendo", policy: "user-runs", source: "default", applies: true, ...overrides };
}

function fakeClient(initial: ErpBuildControlState, setResult?: (policy: ErpBuildPolicy) => Promise<ErpBuildControlState>) {
  let current = initial;
  const client = {
    read: vi.fn(async () => current),
    set: vi.fn(setResult ?? (async (_id: string, policy: ErpBuildPolicy) => {
      current = { ...current, policy, source: "conversation" };
      return current;
    })),
  };
  return client as typeof client & ErpBuildControlClient;
}

function Harness({ chat }: { chat: ControlConversation }): React.JSX.Element {
  const menuController = useComposerMenus();
  return <ComposerErpBuildControl conversation={chat} disabled={false} compact={false} menuController={menuController} />;
}

function renderControl(client: ErpBuildControlClient | null, chat = conversation()) {
  return render(
    <ErpBuildControlContext.Provider value={client}>
      <Harness chat={chat} />
    </ErpBuildControlContext.Provider>,
  );
}

describe("ComposerErpBuildControl", () => {
  it("stays hidden outside ERP workspaces and without a runtime", async () => {
    const client = fakeClient(state({ workspace: null, applies: false }));
    const { container } = renderControl(client);
    await waitFor(() => expect(client.read).toHaveBeenCalledWith(CONVERSATION));
    expect(container).toBeEmptyDOMElement();
    const none = renderControl(null);
    expect(none.container).toBeEmptyDOMElement();
  });

  it("reads from the runtime's cache on a chat switch and fresh only when the menu opens", async () => {
    const client = fakeClient(state());
    const view = renderControl(client);
    const trigger = await screen.findByRole("button", { name: /Current: Tell me what to run/u });
    expect(client.read).toHaveBeenCalledTimes(1);
    expect(client.read).toHaveBeenLastCalledWith(CONVERSATION);
    fireEvent.click(trigger);
    await waitFor(() => expect(client.read).toHaveBeenLastCalledWith(CONVERSATION, { fresh: true }));
    expect(client.read).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(client.read).toHaveBeenCalledTimes(2);
    const other = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    view.rerender(
      <ErpBuildControlContext.Provider value={client}>
        <Harness chat={conversation({ id: other })} />
      </ErpBuildControlContext.Provider>,
    );
    await waitFor(() => expect(client.read).toHaveBeenLastCalledWith(other));
    expect(client.read).toHaveBeenCalledTimes(3);
  });

  it("names the current choice and opens a labelled radio menu from the keyboard", async () => {
    const client = fakeClient(state());
    renderControl(client);
    const trigger = await screen.findByRole("button", {
      name: "Choose who runs Etendo builds and deploys. Current: Tell me what to run.",
    });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const menu = await screen.findByRole("menu", { name: "Etendo builds and deploys" });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute("aria-controls", menu.id);
    const tellMe = screen.getByRole("menuitemradio", { name: /^Tell me what to run/u });
    const agentRuns = screen.getByRole("menuitemradio", { name: /^Agent runs ERP builds/u });
    expect(tellMe).toHaveAttribute("aria-checked", "true");
    expect(agentRuns).toHaveAttribute("aria-checked", "false");
    await waitFor(() => expect(tellMe).toHaveFocus());
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(agentRuns).toHaveFocus();
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(client.set).not.toHaveBeenCalled();
  });

  it("saves a choice, closes the menu and returns focus to the control", async () => {
    const client = fakeClient(state());
    renderControl(client);
    const trigger = await screen.findByRole("button", { name: /Current: Tell me what to run/u });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /^Agent runs ERP builds/u }));
    await waitFor(() => expect(client.set).toHaveBeenCalledWith(CONVERSATION, "agent-runs"));
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    const updated = await screen.findByRole("button", { name: /Current: Agent runs ERP builds/u });
    await waitFor(() => expect(updated).toHaveFocus());
    expect(updated).toHaveTextContent("ERP: agent runs");
  });

  it("keeps the next chat's control when a save from the previous chat finishes late", async () => {
    const other = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    let finishSave: (state: ErpBuildControlState) => void = () => undefined;
    const client: ErpBuildControlClient = {
      read: vi.fn(async (conversationId: string) => state({ conversationId })),
      set: vi.fn(() => new Promise<ErpBuildControlState>((resolve) => { finishSave = resolve; })),
    };
    const view = renderControl(client);
    fireEvent.click(await screen.findByRole("button", { name: /Current: Tell me what to run/u }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /^Agent runs ERP builds/u }));
    await waitFor(() => expect(client.set).toHaveBeenCalledWith(CONVERSATION, "agent-runs"));
    view.rerender(
      <ErpBuildControlContext.Provider value={client}>
        <Harness chat={conversation({ id: other })} />
      </ErpBuildControlContext.Provider>,
    );
    await waitFor(() => expect(client.read).toHaveBeenCalledWith(other));
    await screen.findByRole("button", { name: /Current: Tell me what to run/u });
    await act(async () => {
      finishSave(state({ policy: "agent-runs", source: "conversation" }));
      await Promise.resolve();
    });
    expect(await screen.findByRole("button", { name: /Current: Tell me what to run/u })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Current: Agent runs ERP builds/u })).not.toBeInTheDocument();
  });

  it.each([
    ["finishes", true],
    ["fails", false],
  ] as const)("leaves the next chat's open menu alone when a save from the previous chat %s late", async (_label, succeeds) => {
    const other = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    let finishSave: (state: ErpBuildControlState) => void = () => undefined;
    let failSave: (error: Error) => void = () => undefined;
    const client: ErpBuildControlClient = {
      read: vi.fn(async (conversationId: string) => state({ conversationId })),
      set: vi.fn(() => new Promise<ErpBuildControlState>((resolve, reject) => {
        finishSave = resolve;
        failSave = reject;
      })),
    };
    const view = renderControl(client);
    fireEvent.click(await screen.findByRole("button", { name: /Current: Tell me what to run/u }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /^Agent runs ERP builds/u }));
    await waitFor(() => expect(client.set).toHaveBeenCalledWith(CONVERSATION, "agent-runs"));
    view.rerender(
      <ErpBuildControlContext.Provider value={client}>
        <Harness chat={conversation({ id: other })} />
      </ErpBuildControlContext.Provider>,
    );
    await waitFor(() => expect(client.read).toHaveBeenCalledWith(other));
    const trigger = await screen.findByRole("button", { name: /Current: Tell me what to run/u });
    await waitFor(() => expect(trigger).toBeEnabled());
    // The composer's menu state outlives the switch; open it here if it closed.
    if (!screen.queryByRole("menu")) fireEvent.click(trigger);
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    await act(async () => {
      if (succeeds) finishSave(state({ policy: "agent-runs", source: "conversation" }));
      else failSave(new Error("offline"));
      await Promise.resolve();
    });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: /^Agent runs ERP builds/u })).toBeEnabled();
    expect(screen.getByRole("menuitemradio", { name: /^Tell me what to run/u })).toHaveAttribute("aria-checked", "true");
  });

  it("reads again when the runtime reconnects after a read the lost connection rejected", async () => {
    let calls = 0;
    const client: ErpBuildControlClient = {
      read: vi.fn(async () => {
        calls += 1;
        if (calls === 1) throw new Error("Runtime disconnected.");
        return state();
      }),
      set: vi.fn(async () => state()),
    };
    const at = (status: ConnectionStatus) => (
      <HtmlRenderRuntimeStatusContext.Provider value={status}>
        <ErpBuildControlContext.Provider value={client}>
          <Harness chat={conversation()} />
        </ErpBuildControlContext.Provider>
      </HtmlRenderRuntimeStatusContext.Provider>
    );
    const view = render(at("online"));
    await waitFor(() => expect(client.read).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: /Choose who runs/u })).not.toBeInTheDocument();
    view.rerender(at("offline"));
    expect(client.read).toHaveBeenCalledTimes(1);
    view.rerender(at("online"));
    expect(await screen.findByRole("button", { name: /Current: Tell me what to run/u })).toBeInTheDocument();
    expect(client.read).toHaveBeenCalledTimes(2);
  });

  it("tells the user honestly how far Inertia enforces the choice on the current provider", async () => {
    const supervised = fakeClient(state());
    const first = renderControl(supervised);
    fireEvent.click(await screen.findByRole("button", { name: /Current: Tell me what to run/u }));
    expect(await screen.findByText(/Inertia also refuses these commands when Codex asks to run them/u)).toBeInTheDocument();
    expect(screen.getByText("A change applies from the next message.")).toBeInTheDocument();
    first.unmount();

    const full = fakeClient(state());
    renderControl(full, conversation({ accessMode: "full" }));
    fireEvent.click(await screen.findByRole("button", { name: /Current: Tell me what to run/u }));
    expect(await screen.findByText(/Codex runs commands in this mode without asking Inertia/u)).toBeInTheDocument();
  });

  it("says when the choice follows the parent chat", async () => {
    const client = fakeClient(state({ source: "parent", workspace: "openbravo" }));
    renderControl(client);
    fireEvent.click(await screen.findByRole("button", { name: /Choose who runs Openbravo builds/u }));
    expect(await screen.findByText("Follows the chat that started this one until you choose here.")).toBeInTheDocument();
  });

  it("keeps the menu open with an alert when saving fails", async () => {
    const client = fakeClient(state(), async () => { throw new Error("offline"); });
    renderControl(client);
    fireEvent.click(await screen.findByRole("button", { name: /Current: Tell me what to run/u }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /^Agent runs ERP builds/u }));
    expect(await screen.findByRole("alert")).toHaveTextContent(ERP_BUILD_CONTROL_FAILED);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: /^Tell me what to run/u })).toHaveAttribute("aria-checked", "true");
  });
});

describe("createErpBuildControlClient", () => {
  it("sends the runtime commands and accepts only this chat's result", async () => {
    const request = vi.fn(async (command: { type: string; payload: { conversationId: string } }) => ({
      type: "request.result" as const,
      requestId: "r",
      result: { kind: "conversation.erp-builds" as const, state: state({ conversationId: command.payload.conversationId }) },
    }));
    const client = createErpBuildControlClient(request as never);
    await expect(client.read(CONVERSATION)).resolves.toMatchObject({ policy: "user-runs" });
    await act(async () => {
      await client.set(CONVERSATION, "agent-runs");
    });
    expect(request).toHaveBeenLastCalledWith({
      type: "conversation.erp-builds.set",
      payload: { conversationId: CONVERSATION, policy: "agent-runs" },
    });
    const wrongChat = createErpBuildControlClient((async () => ({
      type: "request.result", requestId: "r",
      result: { kind: "conversation.erp-builds", state: state({ conversationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }) },
    })) as never);
    await expect(wrongChat.read(CONVERSATION)).rejects.toThrow(ERP_BUILD_CONTROL_FAILED);
  });
});
