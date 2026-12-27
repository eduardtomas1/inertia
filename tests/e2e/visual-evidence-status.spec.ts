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
  type Surface,
} from "./support/visual-evidence";
import {
  PASTE_PROBLEM,
  pasteTooMuchAsText,
  pendingApproval,
  pendingQuestion,
  publishSecondApproval,
  seedStatusHistory,
  seedStatusLive,
  setApprovalDetails,
  STATUS_SINCE,
  STATUS_TITLES,
  statusState,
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
      await capture("status-approval-collapsed", theme, size);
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
      await capture("status-approval-details", theme, size);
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
      await capture("status-pending-stepper", theme, size);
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
      await capture("status-question-collapsed", theme, size);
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
      await expect(question.getByRole("radio").first()).toBeEnabled();
      await question.getByRole("radio").first().focus();
      await page.keyboard.press("2");
      await expect(question.getByRole("radio", { name: /Cards/u })).toBeChecked();
      await capture("status-question-choice", theme, size, { keepFocus: true });
    },
  },
  {
    name: "status-secret",
    run: async (theme, size) => {
      await openConversation(STATUS_TITLES.secret);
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
      await expect(statusState(page, "limit")).toContainText("Usage limit reached");
      await capture("status-limit", theme, size);
    },
  },
  {
    name: "status-limit-missed",
    run: async (theme, size) => {
      await openConversation(STATUS_TITLES.missed);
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
      await pasteTooMuchAsText(page);
      await expect(statusState(page, "error")).toContainText(PASTE_PROBLEM);
      await capture("status-error", theme, size);
    },
  },
  {
    name: "status-error-open",
    since: STATUS_SINCE,
    run: async (theme, size) => {
      await openChat("finished");
      await pasteTooMuchAsText(page);
      const error = statusState(page, "error");
      await setStatusExpanded(error, true);
      await expect(error.locator(".status-panel")).toContainText(PASTE_PROBLEM);
      await capture("status-error-open", theme, size);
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
