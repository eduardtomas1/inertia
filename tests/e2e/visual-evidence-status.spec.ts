// @inertia-e2e-resource isolated
import { expect, type Page } from "@playwright/test";

import type { VisualSeed } from "./support/visual-evidence-fixture";
import { setStatusExpanded, statusSurface } from "./support/status-surface";
import {
  buildHas,
  capture,
  captureSurfaces,
  ensureLiveRequest,
  launchVisualEvidence,
  openChat,
  openConversation,
  scrollTranscript,
  type Surface,
} from "./support/visual-evidence";
import {
  clearComposerError,
  dropUnsupportedFile,
  pendingApproval,
  pendingQuestion,
  publishSecondApproval,
  resolveSecondApproval,
  seedStatusHistory,
  seedStatusLive,
  setApprovalDetails,
  STATUS_SINCE,
  STATUS_TITLES,
  statusState,
  UNSUPPORTED_FILE,
} from "./support/visual-evidence-status";

let page!: Page;
let seed!: VisualSeed;

const surfaces: Surface[] = [
  {
    name: "status-approval-collapsed",
    since: STATUS_SINCE,
    run: async (theme, size) => {
      await openChat("approval");
      await ensureLiveRequest("approval");
      const approval = pendingApproval(page);
      await setStatusExpanded(approval, false);
      await scrollTranscript("bottom");
      await capture("status-approval-collapsed", theme, size);
      await setStatusExpanded(approval, true);
    },
  },
  {
    name: "status-approval-details",
    sizes: "all",
    run: async (theme, size) => {
      await openChat("approval");
      await ensureLiveRequest("approval");
      const approval = pendingApproval(page);
      if (buildHas(STATUS_SINCE)) await setStatusExpanded(approval, true);
      await setApprovalDetails(approval, true);
      await scrollTranscript("bottom");
      await capture("status-approval-details", theme, size);
      await setApprovalDetails(approval, false);
    },
  },
  {
    name: "status-pending-stepper",
    run: async (theme, size) => {
      await openChat("approval");
      await ensureLiveRequest("approval");
      await publishSecondApproval(page, seed.approvalRequest);
      if (buildHas(STATUS_SINCE)) {
        await expect(statusSurface(page).getByRole("group", { name: "Pending items" })).toContainText("1/2");
      } else {
        await expect(pendingApproval(page)).toHaveCount(2);
      }
      await scrollTranscript("bottom");
      await capture("status-pending-stepper", theme, size);
      await resolveSecondApproval(page, seed.approvalRequest);
    },
  },
  {
    name: "status-question-collapsed",
    since: STATUS_SINCE,
    run: async (theme, size) => {
      await openChat("question");
      await ensureLiveRequest("question");
      const question = pendingQuestion(page);
      await setStatusExpanded(question, false);
      await scrollTranscript("bottom");
      await capture("status-question-collapsed", theme, size);
      await setStatusExpanded(question, true);
    },
  },
  {
    name: "status-question-choice",
    since: STATUS_SINCE,
    run: async (theme, size) => {
      await openChat("question");
      await ensureLiveRequest("question");
      const question = pendingQuestion(page);
      await setStatusExpanded(question, true);
      await question.getByRole("radio").first().focus();
      await page.keyboard.press("2");
      await expect(question.getByRole("radio", { name: /Cards/u })).toBeChecked();
      await scrollTranscript("bottom");
      await capture("status-question-choice", theme, size, { keepFocus: true });
    },
  },
  {
    name: "status-secret",
    run: async (theme, size) => {
      await openConversation(STATUS_TITLES.secret);
      await scrollTranscript("bottom");
      const secret = statusState(page, "secret");
      await expect(secret).toBeVisible();
      if (buildHas(STATUS_SINCE)) await setStatusExpanded(secret, true);
      await capture("status-secret", theme, size);
    },
  },
  {
    name: "status-limit",
    run: async (theme, size) => {
      await openConversation(STATUS_TITLES.limited);
      await scrollTranscript("bottom");
      await expect(statusState(page, "limit")).toContainText("Usage limit reached");
      await capture("status-limit", theme, size);
    },
  },
  {
    name: "status-limit-missed",
    run: async (theme, size) => {
      await openConversation(STATUS_TITLES.missed);
      await scrollTranscript("bottom");
      const limit = statusState(page, "limit");
      await expect(limit).toContainText("Resume missed");
      await expect(limit.getByRole("button", { name: "Resume now", exact: true })).toBeVisible();
      await capture("status-limit-missed", theme, size);
    },
  },
  {
    name: "status-error",
    run: async (theme, size) => {
      await openChat("finished");
      await scrollTranscript("bottom");
      await dropUnsupportedFile(page);
      await expect(statusState(page, "error")).toContainText(UNSUPPORTED_FILE);
      await capture("status-error", theme, size);
      await clearComposerError(page);
    },
  },
  {
    name: "status-error-open",
    since: STATUS_SINCE,
    run: async (theme, size) => {
      await openChat("finished");
      await scrollTranscript("bottom");
      await dropUnsupportedFile(page);
      const error = statusState(page, "error");
      await setStatusExpanded(error, true);
      await expect(error.locator(".status-panel")).toContainText(UNSUPPORTED_FILE);
      await capture("status-error-open", theme, size);
      await clearComposerError(page);
    },
  },
];

captureSurfaces({
  title: "captures the status surface evidence set",
  surfaces,
  launch: async () => {
    const evidence = await launchVisualEvidence({
      name: "visual-evidence-status",
      seedHistory: seedStatusHistory,
      seedLive: seedStatusLive,
    });
    ({ page, seed } = evidence);
    return evidence;
  },
});
