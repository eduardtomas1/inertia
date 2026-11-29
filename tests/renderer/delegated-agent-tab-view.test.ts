import { describe, expect, it } from "vitest";

import { delegatedAgentTabLabel, delegatedAgentTabView } from "../../src/renderer/src/components/delegated-agents/delegatedAgentTabs";
import { delegatedAgentRow } from "../../src/renderer/src/components/orchestration/delegated-agents-model";
import type { DelegatedAgentShell } from "../../src/renderer/src/components/orchestration/delegated-agents-model";
import { child, minutesAgo, turn } from "./delegated-agents-fixtures";

const cases: [string, DelegatedAgentShell, string][] = [
  ["a running turn", child(1, { latestTurn: turn("running", minutesAgo(3)) }), "Agent 1, running"],
  ["a running thread without a turn", child(2, { latestTurn: null, status: "running" }), "Agent 2, running"],
  ["an approval the user must give", child(3, { latestTurn: turn("running", minutesAgo(3)), pendingApproval: true }), "Agent 3, needs approval"],
  ["a question only the user can answer", child(4, { latestTurn: turn("running", minutesAgo(3)), pendingInput: true, pendingUserInput: true }), "Agent 4, needs input"],
  ["a question the parent agent answers", child(5, { latestTurn: turn("running", minutesAgo(3)), pendingInput: true }), "Agent 5, running"],
  ["a finished turn with a stale approval flag", child(6, { latestTurn: turn("completed", minutesAgo(9), minutesAgo(2)), pendingApproval: true }), "Agent 6"],
  ["a failed turn", child(7, { latestTurn: turn("failed", minutesAgo(9), minutesAgo(2)) }), "Agent 7"],
];

describe("agent tab state", () => {
  it.each(cases)("matches the card row for %s", (_name, shell, label) => {
    const view = delegatedAgentTabView(shell);
    const row = delegatedAgentRow(shell);
    expect(view.status).toBe(row.status);
    expect(view.waitingFor).toBe(row.waitingFor);
    expect(delegatedAgentTabLabel(view)).toBe(label);
  });
});
