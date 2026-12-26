import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ClientCommand, ServerEvent } from "../../src/shared/contracts";
import { CursorSdkContext, type CursorSdkTransport } from "../../src/renderer/src/components/cursor-sdk/CursorSdkContext";
import { ModelChooser } from "../../src/renderer/src/components/ModelChooser";
import { cursorSdkModelRoute } from "../../src/renderer/src/components/cursor-sdk/cursorSdkModelRoute";
import { CursorSdkModels } from "../../src/renderer/src/components/cursor-sdk/CursorSdkModels";
import { createRoot } from "react-dom/client";
import { CURSOR_SDK_VERSION } from "../../src/shared/cursor-sdk-auth";

function setup(available = true, hasCredential = true) {
  const sendCommand = vi.fn(async (command: ClientCommand): Promise<ServerEvent> => {
    if (command.type === "provider.cursor-sdk.status") return {
      type: "request.result", requestId: command.requestId,
      result: { kind: "provider.cursor-sdk.status", available, hasCredential, sdkVersion: CURSOR_SDK_VERSION },
    };
    if (command.type === "provider.cursor-sdk.models") return {
      type: "request.result", requestId: command.requestId,
      result: { kind: "provider.cursor-sdk.models", models: [
        { id: "synthetic-concrete", displayName: "Synthetic concrete" },
        { id: "provider-default", displayName: "Synthetic default" },
      ] },
    };
    throw new Error("Unexpected synthetic command");
  });
  const transport: CursorSdkTransport = { status: "online", sendCommand, subscribe: () => () => undefined };
  const onSelect = vi.fn();
  const route = cursorSdkModelRoute({ id: "synthetic-existing", displayName: "Synthetic existing" })!;
  const view = render(<CursorSdkContext.Provider value={transport}>
    <ModelChooser routes={[]} selectedRoute={route} onSelect={onSelect} />
  </CursorSdkContext.Provider>);
  return { sendCommand, onSelect, view };
}

async function loadModels() {
  fireEvent.click(screen.getByRole("button", { expanded: false }));
  fireEvent.click(await screen.findByRole("button", { name: "Load Cursor SDK models" }, { timeout: 5_000 }));
}

describe("Cursor SDK in the actual model chooser", () => {
  it("probes before discovery and selects only an explicit concrete SDK route", async () => {
    const f = setup();
    expect(f.sendCommand).not.toHaveBeenCalled();
    await loadModels();
    const model = await screen.findByRole("button", { name: "Synthetic concrete · Cursor SDK" }, { timeout: 5_000 });
    expect(f.sendCommand.mock.calls.map(([command]) => command.type)).toEqual(["provider.cursor-sdk.status", "provider.cursor-sdk.models"]);
    expect(screen.queryByText("Synthetic default · Cursor SDK")).toBeNull();
    expect(f.onSelect).not.toHaveBeenCalled();
    fireEvent.click(model);
    expect(f.onSelect).toHaveBeenCalledWith(expect.objectContaining({ selection: expect.objectContaining({
      harnessId: "cursor-sdk", backendProfileId: "builtin:cursor", modelId: "synthetic-concrete",
      alias: null, reasoningEffort: null, contextWindowOverride: null, providerOptions: {}, capabilities: [],
    }) }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Choose model" })).toBeNull());
  });

  it.each([[false, true], [true, false]])("never discovers without availability and credential presence (%s, %s)", async (available, hasCredential) => {
    const f = setup(available, hasCredential);
    await loadModels();
    await screen.findByText(available ? "Sign in with Cursor SDK in Accounts and API keys first." : "Cursor SDK is unavailable in this installation.");
    expect(f.sendCommand).toHaveBeenCalledTimes(1);
    expect(f.onSelect).not.toHaveBeenCalled();
  });
});

describe("Cursor SDK models before the mount effect runs", () => {
  it("keeps a load started before the first passive effect flush", async () => {
    const previous = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      const sendCommand = vi.fn(async (command: ClientCommand): Promise<ServerEvent> => command.type === "provider.cursor-sdk.status"
        ? { type: "request.result", requestId: command.requestId,
          result: { kind: "provider.cursor-sdk.status", available: true, hasCredential: true, sdkVersion: CURSOR_SDK_VERSION } }
        : { type: "request.result", requestId: command.requestId,
          result: { kind: "provider.cursor-sdk.models", models: [{ id: "synthetic-concrete", displayName: "Synthetic concrete" }] } });
      const transport: CursorSdkTransport = { status: "online", sendCommand, subscribe: () => () => undefined };
      const button = new Promise<HTMLButtonElement>((resolve) => {
        const observer = new MutationObserver(() => {
          const found = host.querySelector<HTMLButtonElement>("button.text-button");
          if (!found) return;
          observer.disconnect();
          resolve(found);
        });
        observer.observe(host, { childList: true, subtree: true });
      });
      root.render(<CursorSdkContext.Provider value={transport}>
        <CursorSdkModels onSelect={vi.fn()} query="" />
      </CursorSdkContext.Provider>);
      (await button).click();
      await waitFor(() => expect(host.textContent).toContain("Synthetic concrete · Cursor SDK"), { timeout: 5_000 });
    } finally {
      root.unmount();
      host.remove();
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = previous;
    }
  });
});
