import { describe, expect, it } from "vitest";

import { declarationsFor, parseCssRules, readRendererCss } from "./css-rules";

const styles = readRendererCss("styles.css");
const lane = readRendererCss("components/response-timeline/TurnLane.css");
const footer = readRendererCss("components/response-timeline/TurnFooter.css");
const rules = parseCssRules([styles, lane, footer].join("\n"));

describe("chat lane and rhythm", () => {
  it("derives one chat lane from the transcript width and never widens rows past the composer in narrow panes", () => {
    expect(declarationsFor(rules, ".chat-workspace").get("--chat-lane")).toBe("var(--transcript-max-width)");
    expect(declarationsFor(rules, ".response-turn").get("max-width")).toBe("var(--chat-lane)");
    expect(declarationsFor(rules, ".turn-meta").get("max-width")).toBe("var(--chat-lane)");
    for (const selector of [".turn-execution-rail.is-live", ".turn-execution-rail.is-settled", ".agent-run-flow > .turn-system-notice"]) {
      expect(declarationsFor(rules, selector).get("max-width")).toBe("var(--chat-lane)");
    }
    expect(readRendererCss("components/response-timeline/ApprovalRow.css")).toContain("max-width: var(--chat-lane)");
    expect(readRendererCss("components/agent-request/InputRequestRow.css")).toContain("max-width: var(--chat-lane)");
    expect(readRendererCss("components/agent-request/AgentRequestCard.css")).toContain("max-width: var(--chat-lane)");
    expect(styles).not.toContain("@container response-transcript (max-width: 760px)");
  });

  it("spaces turns on a three-step rhythm that only response density changes", () => {
    const root = declarationsFor(rules, ":root");
    expect([root.get("--turn-step-tight"), root.get("--turn-step"), root.get("--turn-step-loose")]).toEqual(["6px", "14px", "32px"]);
    const compact = declarationsFor(rules, ".chat-workspace.response-density-compact");
    expect([compact.get("--turn-step-tight"), compact.get("--turn-step"), compact.get("--turn-step-loose")]).toEqual(["5px", "12px", "26px"]);
    const comfortable = declarationsFor(rules, ".chat-workspace.response-density-comfortable");
    expect([comfortable.get("--turn-step-tight"), comfortable.get("--turn-step"), comfortable.get("--turn-step-loose")]).toEqual(["8px", "18px", "40px"]);
    const workspace = declarationsFor(rules, ".chat-workspace");
    expect(workspace.get("--response-turn-gap")).toBe("var(--turn-step-loose)");
    expect(workspace.get("--response-block-gap")).toBe("var(--turn-step)");
    expect(workspace.get("--settled-layer-spacing")).toBe("var(--turn-step)");
    expect(workspace.get("--settled-footer-spacing")).toBe("var(--turn-step-tight)");
    expect(declarationsFor(rules, ".response-turn").get("margin")).toBe("0 auto var(--response-turn-gap)");
    expect(declarationsFor(rules, ".response-turn > .message").get("margin-bottom")).toBe("var(--turn-step)");
    expect(declarationsFor(rules, ".response-turn > .turn-user-request-meta").get("margin-bottom")).toBe("var(--turn-step-tight)");
    const flow = declarationsFor(rules, ".agent-run-flow");
    expect(flow.get("gap")).toBe("var(--turn-step-tight)");
    expect(flow.get("margin-bottom")).toBe("var(--turn-step)");
  });
});
