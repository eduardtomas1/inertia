// @inertia-test-suite portable
import { afterEach, describe, expect, it } from "vitest";

import { ProviderManager } from "../../src/server/providers";
import type { ProviderHistoryInjection } from "../../src/server/provider/contracts";
import {
  releaseStreamingCadence,
  releaseStreamingCompletion,
  STREAMING_PROGRESSIVE_PAINT_COUNT,
  streamingAppServer,
  waitForStreamingCompletionReady,
} from "../helpers/desktop-benchmark-streaming-fixture";
import {
  portableFixtureRoot,
  portableNodeExecutable,
  removePortableFixture,
  writeNodeSubcommand,
} from "../helpers/portable-provider-fixture";
import { nativeProviderRunInput } from "./model-route-fixture";

describe("desktop benchmark streaming App Server fixture", { concurrent: false }, () => {
  const roots: string[] = [];
  const managers: ProviderManager[] = [];

  afterEach(async () => {
    await Promise.all(managers.splice(0).map((manager) => manager.disposeAll()));
    await Promise.all(roots.splice(0).map(removePortableFixture));
  });

  it("streams a turn that carries restored history through the production Codex harness", async () => {
    const root = portableFixtureRoot("benchmark streaming");
    roots.push(root);
    const command = portableNodeExecutable(root, "codex");
    writeNodeSubcommand(root, "app-server", streamingAppServer);
    const manager = ProviderManager.createForTests({ commands: { codex: command } });
    managers.push(manager);
    const steps: string[] = [];
    const historyInjection: ProviderHistoryInjection = {
      items: [{ type: "message", role: "user", content: [{ type: "input_text", text: "Earlier request" }] }],
      prompt: "Run deterministic streaming responsiveness sample 1.",
      begin: () => { steps.push("begin"); return true; },
      delivered: () => { steps.push("delivered"); return true; },
      unsupported: () => { steps.push("unsupported"); return true; },
    };
    const deltas: string[] = [];
    let deltaArrived: () => void = () => undefined;
    const nextDelta = (count: number) => new Promise<void>((resolveDelta) => {
      deltaArrived = () => { if (deltas.length >= count) resolveDelta(); };
      deltaArrived();
    });
    const result = manager.run(nativeProviderRunInput({
      providerId: "codex",
      conversationId: "conversation-benchmark-streaming",
      cwd: root,
      prompt: "Run deterministic streaming responsiveness sample 1.\n\n[restored history block]",
      interactionMode: "build",
      access: "supervised",
    }), {
      historyInjection,
      onText: (event) => { deltas.push(event.text); deltaArrived(); },
    });
    for (let count = 1; count <= STREAMING_PROGRESSIVE_PAINT_COUNT; count += 1) {
      await nextDelta(count);
      await releaseStreamingCadence(root, 1);
    }
    await waitForStreamingCompletionReady(root, 1);
    await releaseStreamingCompletion(root, 1);
    await expect(result).resolves.toMatchObject({ status: "completed" });
    expect(steps).toEqual(["begin", "delivered"]);
    expect(deltas[0]).toMatch(/^STREAM_PROVIDER_DELTA_1_\d+ $/u);
    expect(deltas.at(-1)).toMatch(/STREAM_PROVIDER_COMPLETE_1_\d+$/u);
  }, 20_000);
});
