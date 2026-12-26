// @inertia-e2e-resource isolated
import { expect, type Page } from "@playwright/test";

import type { AppFixture, RuntimeTestSnapshot } from "./support/app-fixture";
import { declineNativeRecoverySheet } from "./support/lifecycle-provider-fixture";
import {
  capture,
  captureSurfaces,
  launchVisualEvidence,
  openChat,
  scrollTranscript,
  type Surface,
} from "./support/visual-evidence";
import { statusState } from "./support/visual-evidence-status";

const MAX_CRASHES = 6;

let app!: AppFixture;
let page!: Page;

async function stopLocalService(): Promise<void> {
  for (let crashes = 0; crashes < MAX_CRASHES; crashes += 1) {
    await expect.poll(async () => (await app.runtimeSnapshot()).phase, { timeout: 30_000 }).toBe("ready");
    const crashed = await app.electronApp.evaluate(() => {
      const runtime = Reflect.get(globalThis, "__inertiaTestRuntime") as { crash: () => RuntimeTestSnapshot };
      return runtime.crash();
    });
    let phase = "";
    await expect.poll(async () => {
      const snapshot = await app.runtimeSnapshot();
      phase = snapshot.phase;
      return phase === "stopped" || (phase === "ready" && snapshot.pid !== null && snapshot.pid !== crashed.pid);
    }, { timeout: 30_000 }).toBe(true);
    if (phase === "stopped") return;
  }
  throw new Error(`The local service kept restarting after ${MAX_CRASHES} crashes.`);
}

function forgetErrorsOfTheDeliberateStop(): void {
  app.rendererErrors.splice(0);
}

const surfaces: Surface[] = [
  {
    name: "status-connection",
    run: async (theme, size) => {
      await openChat("finished");
      await scrollTranscript("bottom");
      await stopLocalService();
      const notice = statusState(page, "connection");
      await expect(notice).toContainText("The local service stopped", { timeout: 30_000 });
      await capture("status-connection", theme, size);
      await notice.getByRole("button", { name: "Restart" }).click();
      await expect(page.locator(".app-shell")).toHaveAttribute("data-connection-status", "online", { timeout: 60_000 });
      await expect(notice).toBeHidden();
      forgetErrorsOfTheDeliberateStop();
    },
  },
];

captureSurfaces({
  title: "captures the stopped local service",
  surfaces,
  launch: async () => {
    const evidence = await launchVisualEvidence({ name: "visual-evidence-connection" });
    ({ app, page } = evidence);
    await declineNativeRecoverySheet(app);
    return evidence;
  },
});
