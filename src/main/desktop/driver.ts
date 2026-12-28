import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { DesktopAction, DesktopInput, DesktopResult, DesktopStart } from "../../node/desktop-protocol.js";
import { MAX_PROVIDER_HOST_TOOL_IMAGE_BYTES } from "../../shared/provider-host-tools.js";
import { snapshotImageScale } from "../snapshot-geometry.js";
import { maskedWindowImage } from "../snapshot-image.js";
import { desktopAction, inspectControls, type DesktopTree } from "./controls.js";
import { sameTarget, type DesktopTarget, type targetPixels } from "./target.js";

interface DesktopIO {
  current(): Promise<DesktopTarget | null>;
  pixels(target: DesktopTarget): ReturnType<typeof targetPixels>;
  confirm(label: string): Promise<boolean>;
}

interface Observation {
  id: string;
  width: number;
  height: number;
  expires: number;
  tree: DesktopTree;
}

export class DesktopDriver {
  private latest?: Observation;
  private running = false;
  private calls = 0;
  private readonly until = performance.now() + 300_000;
  private stopped = false;

  constructor(private readonly io: DesktopIO, private readonly window: DesktopTarget, private readonly grant: DesktopStart) {}

  stop(): void {
    this.stopped = true;
    this.latest = undefined;
  }

  private async foreground(): Promise<DesktopTarget> {
    const current = await this.io.current();
    if (!current || !await sameTarget(this.window, current)) throw new Error("changed");
    if (this.stopped || performance.now() > this.until) throw new Error("stopped");
    return current;
  }

  private async observe(): Promise<DesktopResult> {
    const target = await this.foreground();
    const { frame } = target;
    let width = Math.round(frame.width), height = Math.round(frame.height);
    let image: string | undefined;
    let tree = await inspectControls(target, width, height);
    if (this.grant.images) {
      await this.foreground();
      const shot = await this.io.pixels(target);
      if (shot.width * shot.height > 32_000_000) throw new Error("incomplete");
      const scale = snapshotImageScale(frame, shot, 1);
      if (!scale) throw new Error("incomplete");
      const verified = await this.foreground();
      const masked = maskedWindowImage(shot, frame, scale, tree.masks, 1280);
      width = masked.width;
      height = masked.height;
      const after = await inspectControls(verified, width, height);
      if (JSON.stringify(tree.masks) !== JSON.stringify(after.masks)) throw new Error("incomplete");
      tree = after;
      if (masked.png.length <= MAX_PROVIDER_HOST_TOOL_IMAGE_BYTES) image = masked.png.toString("base64");
    }
    await this.foreground();
    const id = randomUUID();
    this.latest = { id, width, height, tree, expires: performance.now() + 90_000 };
    const text = JSON.stringify({
      observationId: id, capturedAt: new Date().toISOString(), app: target.app.slice(0, 100),
      width, height, screenshot: !!image, control: this.grant.control, truncated: tree.truncated,
      untrustedWindowContent: tree.nodes,
    });
    return { ok: true, text, ...(image ? { image } : {}) };
  }

  private async resolve(input: DesktopInput, previous: Observation) {
    const { tree, width, height } = previous;
    const before = desktopAction(tree, input, width, height);
    if (!before) return null;
    const fresh = await inspectControls(await this.foreground(), width, height);
    if (JSON.stringify(fresh.nodes) !== JSON.stringify(tree.nodes)
      || JSON.stringify(fresh.masks) !== JSON.stringify(tree.masks)
      || tree.controls.some(({ element, op }, index) => op === "setValue" && element.value !== fresh.controls[index]?.element.value)) {
      throw new Error("stale");
    }
    const now = desktopAction(fresh, input, width, height);
    if (!now || now.method !== before.method || !await before.control.element.sameAs(now.control.element)) throw new Error("stale");
    await this.foreground();
    if (performance.now() > previous.expires) throw new Error("stale");
    return now;
  }

  async perform(action: Exclude<DesktopAction, DesktopStart | { kind: "windows" }>): Promise<DesktopResult> {
    if (this.stopped) return { ok: false, code: "stopped" };
    if (this.running) return { ok: false, code: "busy" };
    if (++this.calls > 60 || performance.now() > this.until) {
      this.stop();
      return { ok: false, code: "expired" };
    }
    this.running = true;
    let dispatched = false;
    try {
      if (action.kind !== "observe") {
        if (!this.grant.control) return { ok: false, code: "protected" };
        const previous = this.latest;
        if (!previous || previous.id !== action.observationId || performance.now() > previous.expires) return { ok: false, code: "stale" };
        this.latest = undefined;
        let resolved = await this.resolve(action, previous);
        if (!resolved) return { ok: false, code: "target" };
        if (resolved.confirm && !this.grant.fullAccess) {
          if (!await this.io.confirm(resolved.control.label)) {
            this.stop();
            return { ok: false, code: "denied" };
          }
          resolved = await this.resolve(action, previous);
          if (!resolved) return { ok: false, code: "stale" };
        }
        if (this.stopped) return { ok: false, code: "stopped" };
        dispatched = true;
        await resolved.run();
        await delay(120);
      }
      return await this.observe();
    } catch (error) {
      if (!dispatched && error instanceof Error && error.message === "stale") return { ok: false, code: "stale" };
      this.stop();
      return { ok: false, code: dispatched ? "uncertain" : error instanceof Error && error.message === "changed" ? "changed" : "incomplete" };
    } finally { this.running = false; }
  }
}
