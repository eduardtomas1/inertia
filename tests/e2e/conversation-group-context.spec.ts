import { expect, test } from "@playwright/test";
import { join } from "node:path";

import { RuntimeStore } from "../../src/server/database";
import { createAppFixture } from "./support/app-fixture";

test("saves a group brief and appends only selected notes to another project's unsent draft", async ({
  browserName: _browserName,
}, testInfo) => {
  const group = { id: "spring-launch", name: "Spring launch" };
  const sourceTitle = "Improve search ranking";
  const targetTitle = "Write release notes";
  const brief = "Help readers find recent results without losing saved searches.";
  const decisions = "Keep the old links working. Roll out to the beta channel first.";
  const sourceDraft = "Review the ranking tests.";
  const targetDraft = "Outline the release notes.";
  let destination = "";
  const app = await createAppFixture({
    name: "conversation-group-context",
    initialState: "conversation",
    seedSecondProject: true,
    beforeLaunch: ({ testDirectory, workspaceDirectory }) => {
      const store = new RuntimeStore(join(testDirectory, "data", "inertia.sqlite"), workspaceDirectory,
        { recoverInterruptedRuns: false });
      try {
        const { conversations } = store.shellSnapshot();
        const first = conversations.find((chat) => chat.title.endsWith(" fixture"))!;
        const second = conversations.find((chat) => chat.title.endsWith(" companion"))!;
        destination = second.id;
        store.updateProject(second.projectId, { name: "Documentation" });
        store.updateConversation(first.id, { title: sourceTitle, branch: "feature/search" });
        store.updateConversation(second.id, { title: targetTitle, branch: "docs/release-notes" });
        store.createMessage(first.id, "The ranking tests cover saved searches and empty results.", "assistant");
        store.conversationGroups.set({ conversationId: first.id, group });
        store.conversationGroups.set({ conversationId: second.id, group });
        store.selectConversation(first.id);
      } finally {
        store.close();
      }
    },
  });
  try {
    const { page } = app;
    await app.resizeWindow(1280, 900);
    await page.keyboard.press("Escape");
    const chat = (title: string) => page.locator(".activity-thread-select").filter({ hasText: title });
    const message = page.getByRole("textbox", { name: "Message", exact: true });
    const heading = page.getByRole("button", { name: /^Spring launch, group of 2 chats/u });
    const dialog = page.getByRole("dialog", { name: /Spring launch/u });
    const button = (name: string | RegExp) => dialog.getByRole("button", { name, exact: true });
    const field = (name: string) => dialog.getByRole("textbox", { name, exact: true });
    const open = async () => {
      await heading.press("Shift+F10");
      await page.getByRole("menuitem", { name: "Group brief…" }).click();
      await expect(field("Brief")).toBeFocused();
    };
    await chat(targetTitle).click();
    await expect(chat(targetTitle)).toHaveAttribute("aria-current", "page");
    await message.fill(targetDraft);
    await chat(sourceTitle).click();
    await expect(chat(sourceTitle)).toHaveAttribute("aria-current", "page");
    await message.fill(sourceDraft);
    await open();
    await field("Brief").fill(brief);
    await field("Decisions").fill(decisions);
    await button(/^Edit Improve search ranking/u).click();
    await field("Owner").fill("Morgan");
    await button("Use feature/search from chat").click();
    await field("GitHub pull request").fill("https://github.com/studio/search/pull/42");
    await button(/^Done editing Improve search ranking/u).click();
    await button(/^Edit Write release notes/u).click();
    await field("Owner").fill("Riley");
    await button(/^Done editing Write release notes/u).click();
    await button("Save changes").click();
    await expect(dialog.getByText("Saved locally")).toBeVisible();
    await button("Close").click();
    await expect(heading).toBeFocused();
    await expect(message).toHaveValue(sourceDraft);
    await page.reload();
    await expect(message).toHaveValue(sourceDraft);
    await open();
    await expect(field("Brief")).toHaveValue(brief);
    await expect(field("Decisions")).toHaveValue(decisions);
    await expect(button("studio/search#42")).toBeVisible();
    await expect(dialog.getByText("Riley", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("group-brief.png"), animations: "disabled" });

    await button("Use in a chat…").click();
    const chatChoice = dialog.getByRole("combobox", { name: "Destination chat" });
    await expect(chatChoice).toBeFocused();
    await expect(chatChoice).toHaveValue("");
    await chatChoice.selectOption(destination);
    const add = button("Add to draft");
    await expect(add).toBeDisabled();
    await dialog.getByRole("checkbox", { name: "Brief" }).check();
    await dialog.getByRole("checkbox", { name: "Owner · Morgan" }).check();
    await expect(dialog.getByLabel("Text to add")).not.toContainText(sourceTitle);
    await dialog.getByRole("checkbox", { name: "Include selected chat titles" }).check();
    const preview = "Group notes (for reference)\n\nBrief\n" + brief + "\n\nChat · " + sourceTitle + "\nOwner · Morgan";
    await expect(dialog.getByLabel("Text to add")).toHaveJSProperty("textContent", preview);
    await expect(dialog.getByText(/This group spans projects.+Documentation/u)).toBeVisible();
    await expect(add).toBeDisabled();
    await dialog.getByRole("checkbox", { name: /I’ve checked.+Write release notes.+Documentation/u }).check();
    await expect(add).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath("group-brief-preview.png"), animations: "disabled" });
    await app.resizeWindow(800, 620);
    await app.expectNoViewportOverflow();
    await expect(add).toBeInViewport();
    await add.click();
    await expect(dialog).toHaveCount(0);
    await expect(message).toBeFocused();
    await expect(message).toHaveValue(targetDraft + "\n\n" + preview);
    await message.fill("Editable after insertion.");
    await app.resizeWindow(1280, 900);
    await chat(sourceTitle).click();
    await expect(message).toHaveValue(sourceDraft);
    await chat(targetTitle).click();
    await expect(message).toHaveValue("Editable after insertion.");
    expect(app.rendererErrors).toEqual([]);
  } finally {
    await app.close();
  }
});
