import { describe, expect, it } from "vitest";

import {
  delegatedTaskEstimateSignature,
  foldableSubagentTurnKey,
} from "../../src/renderer/src/components/response-timeline/subagent-trace-store";
import { taskTrace } from "./background-task-fixtures";
import { finished, summary } from "./delegation-fixtures";

describe("transcript estimates for delegated tasks", () => {
  it("folds a settled turn only when its native agents and delegated tasks have all settled", () => {
    const traces = new Map([["turn-native", [taskTrace({ id: "n", status: "completed" })]]]);
    const tasks = new Map([
      ["turn-delegated", [finished(1, { sourceTurnId: "turn-delegated" })]],
      ["turn-native", [summary(2, { sourceTurnId: "turn-native" })]],
      ["turn-waiting", [summary(3, { sourceTurnId: "turn-waiting", needsAction: { kind: "approval", turnId: "turn-a" } })]],
    ]);
    expect(foldableSubagentTurnKey(traces, tasks).split("\n")).toEqual(["turn-delegated"]);
    expect(foldableSubagentTurnKey(traces, new Map()).split("\n")).toEqual(["turn-native"]);
  });

  it("changes a turn's estimate signature when a delegated task settles or needs the user", () => {
    const running = summary(1);
    const signatures = new Set([
      delegatedTaskEstimateSignature(undefined),
      delegatedTaskEstimateSignature([running]),
      delegatedTaskEstimateSignature([{ ...running, needsAction: { kind: "question", turnId: "turn-q" } }]),
      delegatedTaskEstimateSignature([finished(1)]),
    ]);
    expect(signatures.size).toBe(4);
  });
});
