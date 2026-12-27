// @inertia-e2e-resource isolated
import { expect, test } from "@playwright/test";
import { join } from "node:path";

import { RuntimeStore } from "../../src/server/database";
import { createAppFixture } from "./support/app-fixture";

for (const { projectName, truncated } of [
  { projectName: "sample", truncated: false },
  {
    projectName: "A deliberately long project name that wraps inside the new-chat heading",
    truncated: true,
  },
]) {
  test(`offers one ${truncated ? "long" : "short"} project switcher in the new-chat heading`, async () => {
    const app = await createAppFixture({
      name: "composer-project-picker",
      initialState: "conversation",
      beforeLaunch: ({ testDirectory, workspaceDirectory }) => {
        const store = new RuntimeStore(
          join(testDirectory, "data", "inertia.sqlite"),
          workspaceDirectory,
          { recoverInterruptedRuns: false },
        );
        try {
          for (const project of store.shellSnapshot().projects) {
            store.updateProject(project.id, { name: projectName });
          }
        } finally {
          store.close();
        }
      },
    });
    try {
      const page = app.page;
      await app.resizeWindow(1440, 920);
      await page.getByRole("button", { name: "Start a new chat" }).click();
      const composer = page.getByRole("region", { name: "Message composer" });
      const heading = page.getByRole("heading", { name: `What should we build in ${projectName}?` });
      await expect(heading).toBeVisible();
      const picker = heading.getByRole("button", { name: `Switch project, ${projectName}` });
      await expect(picker).toBeEnabled();
      await expect(page.getByRole("button", { name: "Project", exact: true })).toHaveCount(0);
      await expect(composer.locator(".composer-project-picker")).toHaveCount(0);

      const checkout = composer.getByRole("group", { name: "Chat checkout context" });
      const branchControl = checkout.locator(".composer-branch-control");
      await expect(branchControl).toBeVisible();
      await expect(branchControl.locator(".composer-checkout-branch")).toHaveAttribute("title", /\S/u);
      await expect(checkout).not.toContainText("Detached HEAD");

      await picker.press("ArrowDown");
      const dialog = page.getByRole("dialog", { name: "Choose project", exact: true });
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(picker).toBeFocused();

      for (const width of [1440, 1024]) {
        await app.resizeWindow(width, 920);
        const geometry = await heading.evaluate((element) => {
          const trigger = element.querySelector<HTMLElement>(".empty-thread-project.is-picker")!;
          const scroll = element.closest<HTMLElement>(".message-scroll")!;
          const triggerBounds = trigger.getBoundingClientRect();
          const scrollBounds = scroll.getBoundingClientRect();
          return {
            contained: triggerBounds.left >= scrollBounds.left - 1 && triggerBounds.right <= scrollBounds.right + 1,
            headingFits: element.scrollWidth <= element.clientWidth + 1,
          };
        });
        expect(geometry, `heading picker at ${width}px`).toEqual({ contained: true, headingFits: true });
        await expect.poll(() => composer.evaluate((element) => {
          const toolbar = element.querySelector<HTMLElement>(".composer-toolbar")!;
          const rail = toolbar.querySelector<HTMLElement>(".composer-primary-rail")!;
          return toolbar.scrollWidth <= toolbar.clientWidth + 1 && rail.scrollWidth <= rail.clientWidth + 1;
        })).toBe(true);
      }
      await app.expectNoViewportOverflow();
      expect(app.rendererErrors).toEqual([]);
    } finally {
      await app.close();
    }
  });
}
