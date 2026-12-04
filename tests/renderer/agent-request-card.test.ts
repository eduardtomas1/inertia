import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { declarationsFor, parseCssRules, readRendererCss } from "./css-rules";

import { InputRequestCard } from "../../src/renderer/src/components/AgentRequestCard";
import { ApprovalRow } from "../../src/renderer/src/components/response-timeline/ApprovalRow";
import {
  agentRequestProviderName,
  buildAgentInputAnswers,
  inputRequestTitle,
} from "../../src/renderer/src/utils/agentInput";
import type {
  AgentApprovalRequest,
  AgentInputRequest,
} from "../../src/shared/contracts";

describe("agent input answers", () => {
  const request = {
    id: "11111111-1111-4111-8111-111111111111",
    providerId: "claude",
    conversationId: "22222222-2222-4222-8222-222222222222",
    runId: "33333333-3333-4333-8333-333333333333",
    turnId: "44444444-4444-4444-8444-444444444444",
    autoResolutionMs: null,
  } satisfies Omit<AgentInputRequest, "questions">;

  it("preserves exact secret and custom values while retaining multiple native option IDs", () => {
    const input: AgentInputRequest = {
      ...request,
      questions: [
        { id: "token", header: "Token", question: "Enter the token", isOther: false, isSecret: true, allowMultiple: false, options: [] },
        {
          id: "targets",
          header: "Targets",
          question: "Choose targets",
          isOther: true,
          isSecret: false,
          allowMultiple: true,
          options: [
            { id: "native-api", label: "API", description: "" },
            { id: "native-web", label: "Web", description: "" },
          ],
        },
      ],
    };

    expect(buildAgentInputAnswers(input, {
      token: "  secret value  ",
      targets: ["native-api", "native-web", "a custom target"],
    })).toEqual({
      token: ["  secret value  "],
      targets: ["native-api", "native-web", "a custom target"],
    });
  });

  it("uses the emitting provider captured on the request for branding", () => {
    expect(agentRequestProviderName("claude")).toBe("Claude");
    expect(inputRequestTitle("claude")).toBe("Claude needs your input");
    expect(inputRequestTitle("cursor")).toBe("Cursor needs your input");
    expect(inputRequestTitle("kimi")).toBe("Kimi Code needs your input");
    expect(inputRequestTitle("opencode")).toBe("OpenCode needs your input");
    expect(inputRequestTitle("codex")).toBe("Codex needs your input");
    expect(inputRequestTitle("future-provider")).toBe("The agent needs your input");
  });

  it("renders an inline approval row with the command visible, inline decisions and every detail one click away", () => {
    const approval: AgentApprovalRequest = {
      id: "55555555-5555-4555-8555-555555555555",
      providerId: "cursor",
      conversationId: request.conversationId,
      runId: request.runId,
      turnId: request.turnId,
      kind: "command",
      title: "Approve command",
      detail: "Run the focused renderer test.",
      command: "npm test -- agent-request-card",
      cwd: "/workspace/inertia",
      reason: "Verify the interaction.",
      networkScope: { protocol: "https", host: "api.example.test" },
      permissionRoots: [
        { access: "read", path: "/workspace/inertia/src" },
        { access: "write", path: "/workspace/inertia/tests" },
      ],
      availableDecisions: ["cancel", "deny", "approve"],
    };
    const html = renderToStaticMarkup(createElement(ApprovalRow, {
      request: approval,
      onRespond: vi.fn(),
    }));

    expect(html).toContain('class="approval-row"');
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Approve command"');
    expect(html).toMatch(/aria-describedby="[^"]+-reason"/u);
    expect(html).toContain('aria-busy="false"');
    expect(html).toContain('data-agent-request-kind="command"');
    expect(html).toContain('data-agent-request-state="approval"');
    expect(html).not.toContain('class="agent-request-card');
    expect(html).toMatch(/<svg[^>]*class="[^"]*lucide-terminal[^"]*approval-row-icon"/u);
    expect(html).toContain("Command approval: ");
    expect(html).toContain('aria-label="Command awaiting approval">npm test -- agent-request-card</code>');
    expect(html).toContain("Verify the interaction.");
    expect(html).toContain("Waiting for approval");
    expect(html.indexOf('data-agent-request-decision="approve"')).toBeLessThan(html.indexOf('data-agent-request-decision="deny"'));
    expect(html).toContain(">Approve once</button>");
    expect(html).toContain(">Deny</button>");
    expect(html).toMatch(/aria-expanded="false"[^>]*aria-label="Show approval details"/u);
    expect(html).toMatch(/class="approval-row-details" hidden="">/u);
    expect(html).toContain("Command · Approve command");
    expect(html).toContain("Run the focused renderer test.");
    expect(html).toContain("/workspace/inertia");
    expect(html).toContain("HTTPS · api.example.test");
    expect(html).toContain("read: /workspace/inertia/src");
    expect(html).toContain("write: /workspace/inertia/tests");
    expect(html).toContain('data-agent-request-decision="cancel"');
    expect(html).toContain(">Cancel turn</button>");
    expect(html).not.toContain('aria-live="polite"');
  });

  it("offers only the decisions the provider allows and names non-command requests by their title", () => {
    const approval: AgentApprovalRequest = {
      id: "66666666-6666-4666-8666-666666666666",
      providerId: "codex",
      conversationId: request.conversationId,
      runId: request.runId,
      turnId: request.turnId,
      kind: "file-change",
      title: "Edit src/index.ts",
      detail: null,
      command: null,
      cwd: null,
      reason: null,
      networkScope: null,
      permissionRoots: [],
      availableDecisions: ["approve"],
    };
    const html = renderToStaticMarkup(createElement(ApprovalRow, { request: approval, onRespond: vi.fn() }));

    expect(html).toContain("File change approval: ");
    expect(html).toContain('<span class="approval-row-title">Edit src/index.ts</span>');
    expect(html).toContain(">Approve once</button>");
    expect(html).not.toContain(">Deny</button>");
    expect(html).not.toContain("approval-row-details");
    expect(html).not.toContain("aria-describedby");
  });

  it("keeps question groups keyboard-native and secret answers masked and labelled", () => {
    const input: AgentInputRequest = {
      ...request,
      providerId: "opencode",
      questions: [
        {
          id: "strategy",
          header: "Strategy",
          question: "Choose a strategy",
          isOther: false,
          isSecret: false,
          allowMultiple: false,
          options: [
            { id: "focused", label: "Focused", description: "Change only the card." },
            { id: "broad", label: "Broad", description: "Change the timeline too." },
          ],
        },
        {
          id: "token",
          header: "Token",
          question: "Enter the secret token",
          isOther: false,
          isSecret: true,
          allowMultiple: false,
          options: [],
        },
      ],
    };
    const html = renderToStaticMarkup(createElement(InputRequestCard, {
      request: input,
      onRespond: vi.fn(),
    }));

    expect(html).toContain("OpenCode needs your input");
    expect(html).not.toContain("will continue after every question is answered");
    expect(html).not.toContain("Input required");
    expect(html).not.toContain("aria-describedby");
    expect(html).toMatch(/<legend><span class="agent-input-question-header">[^<]+<\/span>Choose a strategy<\/legend>/u);
    expect(html).toMatch(/<svg[^>]*class="[^"]*lucide-message-circle-question[^"]*agent-request-icon"/u);
    expect(html).toMatch(/aria-label="Previous question"[^>]*><svg[^>]*lucide-chevron-left/u);
    expect(html).toContain('data-agent-request-kind="input"');
    expect(html).toContain('data-agent-request-state="question"');
    expect(html).toContain(`id="agent-input-request-${input.id}"`);
    expect(html).toContain('aria-busy="false"');
    expect(html).toContain("<fieldset");
    expect(html).toContain('type="radio"');
    expect(html).toContain(`name="${input.id}-strategy"`);
    expect(html).toContain('aria-label="Question navigation"');
    expect(html).toContain(">Next</button>");
    expect(html).not.toContain("→");
    expect(html).not.toContain("←");
    expect(html).toContain('aria-label="Go to question 2"');
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('type="text"');
    expect(html).not.toContain('aria-live="polite"');
  });

  it("draws the question card as one raised surface with a status-tinted edge, icon and eyebrow, without stripes or tinted controls", () => {
    const rules = parseCssRules(readRendererCss("components/agent-request/AgentRequestCard.css", "components/BeautifulUiMotion.css"));
    const card = declarationsFor(rules, ".agent-request-card");
    expect(card.get("border")).toBe("1px solid color-mix(in srgb, var(--agent-request-tone) 32%, var(--line))");
    expect(card.get("--agent-request-tone")).toBe("var(--status-input)");
    expect(card.get("background")).toBe("var(--surface-raised)");
    expect(card.has("border-inline-start")).toBe(false);
    expect(declarationsFor(rules, ".agent-request-icon").get("color")).toBe("var(--agent-request-tone)");
    expect(declarationsFor(rules, ".agent-request-eyebrow").get("color")).toBe("var(--agent-request-tone)");
    expect(declarationsFor(rules, ".agent-request-actions .primary-button").get("min-height")).toBe("24px");
    expect(declarationsFor(rules, ".agent-request-heading strong").get("font-weight")).toBe("500");
    const option = declarationsFor(rules, ".agent-input-options label");
    expect(option.get("background")).toBe("transparent");
    expect(declarationsFor(rules, ".agent-input-options label:has(input:checked)").get("background"))
      .toBe("var(--fill-strong)");
    expect(declarationsFor(rules, ".agent-input-options input::before").get("background")).toBe("var(--text)");
    expect(declarationsFor(rules, ".agent-input-question:disabled").get("opacity")).toBe("var(--disabled-opacity)");
    const questionHeader = declarationsFor(rules, ".agent-input-question-header");
    expect(questionHeader.get("font-size")).toBe("var(--text-base)");
    expect(questionHeader.get("font-weight")).toBe("500");
    expect(questionHeader.get("color")).toBe("var(--text)");
    expect(questionHeader.has("text-transform")).toBe(false);
    expect(questionHeader.has("letter-spacing")).toBe(false);
    expect(declarationsFor(rules, ".agent-input-page-dots > button[data-answered=\"true\"]").get("background"))
      .toBe("var(--text-muted)");
    const css = readRendererCss("styles.css", "components/agent-request/AgentRequestCard.css", "components/BeautifulUiMotion.css");
    expect(css).not.toMatch(/\.agent-(?!request-card[ {.])[\w-]+[^{}]*\{[^}]*var\(--(?:status-input|status-approval|accent-strong)\)/u);
    expect(css).not.toContain(".agent-request-command");
    expect(css).not.toContain(".agent-request-details");
  });

  it("draws the approval row as a light inline work row: no card fill, tokens only, a calm status and quiet text actions", () => {
    const rules = parseCssRules(readRendererCss("components/response-timeline/ApprovalRow.css"));
    const row = declarationsFor(rules, ".approval-row");
    expect(row.get("max-width")).toBe("var(--chat-lane)");
    expect(row.has("background")).toBe(false);
    expect(row.has("border")).toBe(false);
    expect(declarationsFor(rules, ".approval-row-status").get("color")).toBe("var(--status-approval)");
    const action = declarationsFor(rules, ".approval-row-action");
    expect(action.get("background")).toBe("transparent");
    expect(action.get("border")).toBe("0");
    expect(declarationsFor(rules, ".approval-row-action:focus-visible").get("outline")).toBe("2px solid var(--focus-ring)");
    expect(action.get("min-height")).toBe("22px");
    expect(action.get("position")).toBe("relative");
    expect(declarationsFor(rules, ".approval-row-action::after").get("inset")).toBe("-2px 0");
    expect(declarationsFor(rules, ".approval-row-action.is-more").get("width")).toBe("22px");
    expect(declarationsFor(rules, ".approval-row-action.is-more::after").get("inset")).toBe("-2px");
    const answer = parseCssRules(readRendererCss("components/agent-request/InputRequestRow.css"));
    expect(declarationsFor(answer, ".input-request-row-action").get("position")).toBe("relative");
    expect(declarationsFor(answer, ".input-request-row-action::after").get("inset")).toBe("-2px 0");
    const drawer = parseCssRules(readRendererCss("components/composer/ComposerQuestionDrawer.css"));
    expect(declarationsFor(drawer, ".composer-question-page").get("width")).toBe("24px");
    expect(declarationsFor(drawer, ".composer-question-page::after").get("inset")).toBe("-1px");
    expect(declarationsFor(rules, ".approval-row-details:not([hidden])").get("display")).toBe("flex");
    const css = readRendererCss("components/response-timeline/ApprovalRow.css");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/iu);
    expect(css).not.toMatch(/transition:[^;]*\b(?:height|max-height)\b/u);
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("@media (forced-colors: active)");
  });

  it("keeps the pending-input notice quiet with a plain secondary action", () => {
    const rules = parseCssRules(readRendererCss("components/composer/ComposerBannerDock.css"));
    const notice = declarationsFor(rules, ".pending-input-notice");
    expect(notice.get("color")).toBe("var(--text-muted)");
    expect(notice.get("border")).toBe("1px solid var(--line)");
    const action = declarationsFor(rules, ".pending-input-notice button");
    expect(action.get("font-weight")).toBe("500");
    expect(action.get("border")).toBe("1px solid var(--line)");
    expect(action.get("background")).toBe("transparent");
    expect(declarationsFor(rules, ".pending-input-notice button:active").get("background")).toBe("var(--fill-strong)");
  });
});
