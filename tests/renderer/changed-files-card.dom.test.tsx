import { readFileSync } from "node:fs";

import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ChangedFilesSummary } from "../../src/renderer/src/components/response-timeline/changedFiles";
import type { ResponseTimelineProps } from "../../src/renderer/src/components/response-timeline/types";
import type { TurnGitArtifact } from "../../src/shared/contracts";

const conversationId = "52525252-5252-4525-8525-525252525252";

function artifact(fileCount: number, turnId = "turn-latest"): TurnGitArtifact {
  return {
    id: `artifact-${turnId}`,
    turnId,
    conversationId,
    runId: `run-${turnId}`,
    repositoryIdentity: "a".repeat(64),
    worktreeIdentity: "b".repeat(64),
    branch: "main",
    beforeCheckpointId: null,
    beforeFingerprint: "c".repeat(64),
    afterFingerprint: "d".repeat(64),
    files: Array.from({ length: fileCount }, (_, index) => ({
      path: `src/file-${index + 1}.ts`,
      previousPath: null,
      status: "modified" as const,
      insertions: index + 1,
      deletions: 1,
      binary: false,
      untracked: false,
      staged: false,
      unstaged: true,
      indexStatus: ".",
      worktreeStatus: "M",
    })),
    insertions: 40,
    deletions: 7,
    status: "ready",
    completeness: "complete",
    patchState: "available",
    patchDigest: "e".repeat(64),
    capturedAt: "2026-07-23T10:01:00.000Z",
    terminalAssistantMessageId: `assistant-${turnId}`,
    failureReason: null,
    absenceReason: null,
  };
}

function timelineProps(update: Partial<ResponseTimelineProps> = {}): ResponseTimelineProps {
  return {
    onOpenTurnDiff: vi.fn(),
    onOpenTurnFile: vi.fn(),
    onCompareTurnArtifacts: vi.fn(),
    ...update,
  } as unknown as ResponseTimelineProps;
}

describe("changed files card", () => {
  it("opens the latest turn's card with five rows and reveals the rest on request", () => {
    const props = timelineProps();
    const onBeforeToggle = vi.fn();
    render(<ChangedFilesSummary artifact={artifact(8)} previousTurnId={null} defaultOpen props={props} onBeforeToggle={onBeforeToggle} />);
    const card = screen.getByRole("region", { name: "Changed by this turn" });
    const disclosure = within(card).getByRole("button", { name: /8 files changed/u });
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(within(card).getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(within(card).getByRole("button", { name: "Show 3 more files" }));
    expect(onBeforeToggle).toHaveBeenCalledOnce();
    expect(within(card).getAllByRole("listitem")).toHaveLength(8);
    expect(within(card).queryByRole("button", { name: /more files/u })).toBeNull();
  });

  it("keeps older cards collapsed and follows a later demotion unless the reader chose", () => {
    const props = timelineProps();
    const view = render(<ChangedFilesSummary artifact={artifact(2)} previousTurnId={null} defaultOpen props={props} />);
    const disclosure = screen.getByRole("button", { name: /2 files changed/u });
    const body = document.getElementById(disclosure.getAttribute("aria-controls")!)!;
    expect(body).toBeVisible();
    view.rerender(<ChangedFilesSummary artifact={artifact(2)} previousTurnId={null} defaultOpen={false} props={props} />);
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(body).not.toBeVisible();
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    view.rerender(<ChangedFilesSummary artifact={artifact(2)} previousTurnId={null} defaultOpen={false} props={props} />);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
  });

  it("reviews the exact turn diff and compares with the previous turn from the More menu", () => {
    const props = timelineProps();
    render(<ChangedFilesSummary artifact={artifact(1)} previousTurnId="turn-earlier" props={props} />);
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(props.onOpenTurnDiff).toHaveBeenCalledWith("turn-latest");
    const more = screen.getByRole("button", { name: "More changed-file actions" });
    expect(more).toHaveAttribute("aria-haspopup", "menu");
    fireEvent.click(more);
    const menu = screen.getByRole("menu", { name: "Changed-file actions" });
    expect(more).toHaveAttribute("aria-controls", menu.id);
    expect(within(menu).getByRole("menuitem", { name: "Compare with previous turn" })).toHaveFocus();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Compare with previous turn" }));
    expect(props.onCompareTurnArtifacts).toHaveBeenCalledWith("turn-earlier", "turn-latest");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(more).toHaveFocus();
  });

  it("omits the More menu without an earlier compatible turn and disables Review without a patch", () => {
    render(<ChangedFilesSummary
      artifact={{ ...artifact(1), patchState: "expired" }}
      previousTurnId={null}
      props={timelineProps()}
    />);
    expect(screen.queryByRole("button", { name: "More changed-file actions" })).toBeNull();
    expect(screen.getByRole("button", { name: "Review" })).toBeDisabled();
  });

  it("styles the card with theme tokens only and never animates its height", () => {
    const css = readFileSync("src/renderer/src/components/response-timeline/ChangedFilesCard.css", "utf8");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/iu);
    expect(css).not.toMatch(/transition:[^;]*height/u);
    expect(css).toContain("max-width: var(--chat-lane)");
    expect(css).toMatch(/\.turn-changed-files-menu\.conversation-menu \{[^}]*border-radius: 8px;/u);
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("@media (forced-colors: active)");
  });
});
