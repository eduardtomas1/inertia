// @inertia-e2e-resource isolated
import { openLocalProjectFromDialog } from "./support/add-project";
import { expect, test } from "@playwright/test";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import Database from "better-sqlite3";

import { createAppFixture } from "./support/app-fixture";
import { rightPanelToggle, selectWorkspaceTool } from "./support/workspace-tools";

test("keeps the right panel available while an isolated draft worktree materializes", async () => {
  const app = await createAppFixture({
    name: "isolated-draft",
    initialState: "empty",
    initialNewThreadMode: "worktree",
    beforeLaunch: ({ testDirectory }) => {
      const database = new Database(join(
        testDirectory,
        "data",
        "inertia.sqlite",
      ));
      database.prepare(`
        UPDATE app_state
        SET workspace_startup_surface = 'tools'
        WHERE id = 1
      `).run();
      database.close();
    },
  });
  try {
    await app.page.evaluate(() => window.localStorage.setItem(
      "inertia:layout:last-workspace-tool:v2",
      "terminal",
    ));
    await app.page.reload();
    await app.page.locator('.app-shell[data-connection-status="online"]')
      .waitFor();
    await expect(app.page.getByRole("button", {
      name: "Add your first project",
    })).toBeVisible();
    await app.electronApp.evaluate(({ dialog }, directory) => {
      Reflect.set(dialog, "showOpenDialog", async () => ({
        canceled: false,
        filePaths: [directory],
        bookmarks: [],
      }));
    }, app.workspaceDirectory);
    await app.page.getByRole("button", {
      name: "Add your first project",
    }).click();
    await openLocalProjectFromDialog(app.page);
    await expect(app.page.getByRole("heading", {
      name: /^What should we build in .+\?$/u,
      level: 3,
    })).toBeVisible();

    const workspaceTools = app.page.getByRole("complementary", {
      name: "Workspace tools",
    });
    const unavailableReason =
      "Available after the first message creates this chat's workspace.";
    await expect(rightPanelToggle(app.page)).toBeEnabled();
    await expect(rightPanelToggle(app.page)).toHaveAttribute("aria-pressed", "false");
    await expect(workspaceTools).toHaveCount(0);
    await rightPanelToggle(app.page).click();
    await expect(workspaceTools).toBeVisible();
    await expect(workspaceTools.getByRole("tab")).toHaveCount(0);
    const launcher = workspaceTools.getByRole("group", {
      name: "Open a surface",
    });
    await expect(launcher).toBeVisible();
    const terminalToggle = app.page.locator("[data-panel-layout-controls]").getByRole("button", {
      name: "Workspace tools are available after the first message creates this chat's workspace.",
      exact: true,
    });
    await expect(terminalToggle).toBeDisabled();
    await expect(terminalToggle).not.toHaveAttribute("title");
    await expect(launcher.locator("[aria-disabled]")).toHaveCount(0);
    await expect(launcher.getByRole("heading")).toHaveCount(0);
    for (const surface of ["Changes", "Files", "Browser", "Terminal"]) {
      await expect(launcher.getByRole("button", {
        name: new RegExp(`^${surface}`, "u"),
      })).toHaveCount(0);
    }
    await expect(launcher.locator(".workspace-panel-launcher-notes > p")).toHaveText(
      `Changes, Files, Browser, Terminal ${unavailableReason}`,
    );
    await expect(launcher).toHaveAttribute("data-surface-launcher-keys", "HAUGP");
    for (const surface of ["Background tasks", "Usage", "Goal", "Plan"]) {
      await expect(launcher.getByRole("button", {
        name: new RegExp(`^${surface}`, "u"),
      })).toBeEnabled();
    }
    await expect(app.page.getByLabel("Terminal panel")).toHaveCount(0);

    const databasePath = join(
      app.testDirectory,
      "data",
      "inertia.sqlite",
    );
    const database = new Database(databasePath);
    const row = database.prepare("SELECT COUNT(*) AS count FROM conversations")
      .get() as { count: number };
    database.close();
    expect(row.count).toBe(0);
    await selectWorkspaceTool(workspaceTools, "Usage");
    await expect(workspaceTools.getByRole("tab", { name: "Usage" }))
      .toHaveAttribute("aria-selected", "true");

    await app.page.getByRole("textbox", { name: "Message" })
      .fill("Inspect this isolated worktree.");
    await app.page.getByRole("button", { name: "Send message" }).click();
    await expect(
      app.page.getByLabel("Thread transcript").getByText(
        "Inspect this isolated worktree.",
        { exact: true },
      ),
    ).toBeVisible();

    const readMaterializedConversation = (): {
      count: number;
      worktreePath: string | null;
    } => {
      const current = new Database(databasePath, { readonly: true });
      try {
        const count = (
          current.prepare("SELECT COUNT(*) AS count FROM conversations")
            .get() as { count: number }
        ).count;
        const worktreePath = (
          current.prepare(`
            SELECT worktree_path AS worktreePath
            FROM conversations
            LIMIT 1
          `).get() as { worktreePath: string | null } | undefined
        )?.worktreePath ?? null;
        return { count, worktreePath };
      } finally {
        current.close();
      }
    };
    await expect.poll(readMaterializedConversation).toMatchObject({
      count: 1,
      worktreePath: expect.any(String),
    });
    const { worktreePath } = readMaterializedConversation();
    expect(worktreePath).toBeTruthy();
    expect(worktreePath).not.toBe(app.workspaceDirectory);
    await expect.poll(
      () => stat(worktreePath!).then(
        (metadata) => metadata.isDirectory(),
        () => false,
      ),
    ).toBe(true);
    await expect(
      stat(join(worktreePath!, ".git")).then((metadata) => metadata.isFile()),
    ).resolves.toBe(true);

    await expect(app.page.getByLabel("Terminal panel")).toHaveCount(0);
    await expect(workspaceTools.getByRole("tab", { name: "Usage" }))
      .toHaveAttribute("aria-selected", "true");
    await workspaceTools.getByRole("button", { name: "Add panel surface" }).click();
    const availableSurfaces = app.page.getByRole("menu", { name: "Add panel surface" });
    await expect(availableSurfaces.getByRole("menuitem", { name: /^Files/u })).toBeEnabled();
    await expect(availableSurfaces.locator('[aria-disabled="true"]')).toHaveCount(0);
    await availableSurfaces.getByRole("menuitem", { name: /^Files/u }).click();
    await expect(
      workspaceTools.getByRole("tree", { name: "Files" }),
    ).toBeVisible();
    await expect(
      workspaceTools.getByRole("treeitem", {
        name: "sample.ts",
        exact: true,
      }),
    ).toBeVisible();
    expect(app.rendererErrors).toEqual([]);
  } finally {
    await app.close();
  }
});
