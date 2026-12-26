import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ComposerErpBuildControl } from "../../src/renderer/src/components/composer/ComposerErpBuildControl";
import {
  ErpBuildControlContext,
  type ErpBuildControlClient,
} from "../../src/renderer/src/components/composer/erpBuildControlClient";
import type { Conversation } from "../../src/shared/contracts";
import type { ErpBuildControlState } from "../../src/shared/erp-build-policy-contract";

const menuModule = vi.hoisted(() => ({ loads: 0, failNext: true }));

vi.mock("../../src/renderer/src/components/composer/ComposerErpBuildMenu", () => {
  menuModule.loads += 1;
  if (menuModule.failNext) {
    menuModule.failNext = false;
    throw new Error("chunk failed to load");
  }
  return {
    ComposerErpBuildMenu: ({ state }: { state: ErpBuildControlState }) => (
      <button type="button">ERP control for {state.conversationId}</button>
    ),
  };
});

const ERP_CHAT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ERP_CHAT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PLAIN_CHAT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function chat(id: string): Pick<Conversation, "id" | "providerId" | "modelSelection" | "accessMode" | "interactionMode"> {
  return {
    id,
    providerId: "codex",
    modelSelection: { harnessId: "codex-app-server" } as Conversation["modelSelection"],
    accessMode: "supervised",
    interactionMode: "build",
  };
}

const menuController = {
  menu: null,
  toggleMenu: () => undefined,
  dismissMenu: () => undefined,
  setMenuTrigger: () => undefined,
  setMenuPopover: () => undefined,
  handleComposerMenuNavigation: () => undefined,
  handleComposerMenuTriggerKeyDown: () => undefined,
};

function control(client: ErpBuildControlClient, id: string): React.JSX.Element {
  return (
    <ErpBuildControlContext.Provider value={client}>
      <ComposerErpBuildControl conversation={chat(id)} disabled={false} compact={false} menuController={menuController} />
    </ErpBuildControlContext.Provider>
  );
}

describe("ComposerErpBuildControl loading", () => {
  it("loads the control only for ERP chats and tries a failed load again on the next one", async () => {
    const client: ErpBuildControlClient = {
      read: vi.fn(async (conversationId: string) => ({
        conversationId,
        workspace: conversationId === PLAIN_CHAT ? null : "etendo",
        policy: "user-runs",
        source: "default",
        applies: conversationId !== PLAIN_CHAT,
      } satisfies ErpBuildControlState)),
      set: vi.fn(),
    };

    const view = render(control(client, PLAIN_CHAT));
    await waitFor(() => expect(client.read).toHaveBeenCalledWith(PLAIN_CHAT));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(menuModule.loads).toBe(0);
    expect(view.container).toBeEmptyDOMElement();

    view.rerender(control(client, ERP_CHAT));
    await waitFor(() => expect(menuModule.loads).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(view.container).toBeEmptyDOMElement();

    view.rerender(control(client, OTHER_ERP_CHAT));
    expect(await screen.findByRole("button", { name: `ERP control for ${OTHER_ERP_CHAT}` })).toBeInTheDocument();
    expect(menuModule.loads).toBe(2);
    expect(client.set).not.toHaveBeenCalled();
  });
});
