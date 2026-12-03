import { describe, expect, it } from "vitest";

import { codexDynamicToolLabel } from "../../src/server/codex/app-server-item-labels";
import { hostToolActivityTitle } from "../../src/shared/activity-display";

function title(item: Record<string, unknown>, status: "running" | "completed" | "failed" = "completed"): string | null {
  return hostToolActivityTitle({ kind: "tool", title: codexDynamicToolLabel(item as never), status, detail: "Output:\nok" });
}

describe("Codex dynamic tool labels in proxy mode", () => {
  it("labels an inertia_tool_call row by the tool it ran", () => {
    expect(codexDynamicToolLabel({ tool: "inertia_tool_call", arguments: { name: "inertia_create_conversation", arguments: {} } }))
      .toBe("Tool · inertia_create_conversation");
    expect(title({ tool: "inertia_tool_call", arguments: { name: "inertia_create_conversation" } })).toBe("Started a chat");
    expect(title({ tool: "inertia_tool_call", arguments: { name: "inertia_queue", arguments: { action: "reorder" } } }))
      .toBe("Reordered queued messages");
  });

  it("falls back to the proxy tool for missing, foreign or recursive targets", () => {
    for (const call of [undefined, {}, { name: "shell" }, { name: "inertia_tool_call" }, { name: "inertia_tool_search" }, { name: "INERTIA_X" }]) {
      expect(codexDynamicToolLabel({ tool: "inertia_tool_call", ...(call ? { arguments: call } : {}) })).toBe("Tool · inertia_tool_call");
    }
    expect(title({ tool: "inertia_tool_call" })).toBe("Ran an Inertia tool");
    expect(codexDynamicToolLabel({ tool: "inertia_list_models" })).toBe("Tool · inertia_list_models");
    expect(codexDynamicToolLabel({})).toBe("Dynamic tool");
  });
});
