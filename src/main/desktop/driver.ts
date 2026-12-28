import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { DesktopAction, DesktopInput, DesktopResult, DesktopStart } from "../../node/desktop-protocol.js";
import { MAX_PROVIDER_HOST_TOOL_IMAGE_BYTES } from "../../shared/provider-host-tools.js";
import { protectedGeometry, snapshotImageScale, windowImageSize } from "../snapshot-geometry.js";
import { maskedWindowImage } from "../snapshot-image.js";
import { desktopAction, inspectControls, type DesktopTree } from "./controls.js";
import { sameView, sameWindow, type DesktopTarget, type targetPixels } from "./target.js";

interface DesktopIO {
  current(): Promise<DesktopTarget | null>;
  pixels(target: DesktopTarget): ReturnType<typeof targetPixels>;
  confirm(label: string): Promise<boolean>;
  observed?(target: DesktopTarget): void;
}

interface Observation {
  id: string;
  width: number;
  height: number;
  expires: number;
  tree: DesktopTree;
  target: DesktopTarget;
}

type WrittenField = { element: DesktopTarget["element"]; text: string };

export class DesktopDriver {
  private latest?: Observation;
  private running = false;
  private calls = 0;
  private readonly until = performance.now() + 300_000;
  private stopped = false;
  private shared = false;

  constructor(private readonly io: DesktopIO, private window: DesktopTarget, private readonly grant: DesktopStart) {}

  stop(): void {
    this.stopped = true;
    this.latest = undefined;
  }

  private async foreground(): Promise<DesktopTarget> {
    const current = await this.io.current();
    if (!current || !await sameWindow(this.window, current) || (!this.shared && !sameView(this.window, current))) throw new Error("changed");
    if (this.stopped || performance.now() > this.until) throw new Error("stopped");
    return current;
  }

  private async observe(written?: WrittenField): Promise<DesktopResult> {
    this.latest = undefined;
    for (let attempt = 0; ; attempt++) {
      try { return await this.capture(written); }
      catch (error) {
        if (!(error instanceof Error) || (error.message !== "unstable" && error.name !== "ElementStaleError")) throw error;
        if (attempt === 2) throw new Error("unstable");
        await delay(150);
      }
    }
  }

  private async capture(written?: WrittenField): Promise<DesktopResult> {
    const target = await this.foreground();
    const { frame } = target;
    let { width, height } = windowImageSize(frame, 1280);
    let image: string | undefined;
    let tree = await inspectControls(target, width, height, this.grant.images);
    if (this.grant.images && !sameView(target, await this.foreground())) throw new Error("unstable");
    const shot = this.grant.images ? await this.io.pixels(target) : null;
    if (shot) {
      if (shot.width * shot.height > 32_000_000) throw new Error("incomplete");
      const scale = snapshotImageScale(frame, shot, 1);
      if (!scale) throw new Error("incomplete");
      const verified = await this.foreground();
      if (!sameView(target, verified)) throw new Error("unstable");
      ({ width, height } = windowImageSize(shot, 1280));
      const after = await inspectControls(verified, width, height, true);
      if (protectedGeometry(tree.masks) !== protectedGeometry(after.masks)) throw new Error("unstable");
      const masked = maskedWindowImage(shot, frame, scale, tree.masks, 1280);
      tree = after;
      if (masked.png.length <= MAX_PROVIDER_HOST_TOOL_IMAGE_BYTES) image = masked.png.toString("base64");
    }
    let valueMatched: boolean | undefined;
    if (written) {
      for (const { element, op } of tree.controls) {
        if (op === "setValue" && await written.element.sameAs(element).catch(() => false)) {
          valueMatched = element.value === written.text;
          break;
        }
      }
    }
    if (!sameView(target, await this.foreground())) throw new Error("unstable");
    this.shared = true;
    this.window = target;
    this.io.observed?.(target);
    const id = randomUUID();
    this.latest = { id, width, height, tree, target, expires: performance.now() + 90_000 };
    const text = JSON.stringify({
      observationId: id, capturedAt: new Date().toISOString(), app: target.app.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 100),
      valueMatched,
      width, height, screenshot: !!image, control: this.grant.control, truncated: tree.truncated,
      untrustedWindowContent: tree.nodes,
    });
    return { ok: true, text, ...(image ? { image } : {}) };
  }

  private async resolve(input: DesktopInput, previous: Observation) {
    const { tree, width, height } = previous;
    const before = desktopAction(tree, input, width, height);
    if (!before) return null;
    const target = await this.foreground();
    if (!sameView(previous.target, target)) throw new Error("stale");
    const fresh = await inspectControls(target, width, height, this.grant.images);
    if (protectedGeometry(fresh.masks) !== protectedGeometry(tree.masks)
      || tree.controls.some(({ element, op }, index) => op === "setValue" && element.value !== fresh.controls[index]?.element.value)) {
      throw new Error("stale");
    }
    const now = desktopAction(fresh, input, width, height);
    if (!now || now.method !== before.method || now.control.state !== before.control.state
      || !await before.control.element.sameAs(now.control.element).catch(() => false)) throw new Error("stale");
    if (!sameView(previous.target, await this.foreground())) throw new Error("stale");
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
        try { await resolved.run(); }
        catch (error) {
          if (error instanceof Error && "delivery" in error && error.delivery === "not_delivered") {
            return { ok: false, code: error.name === "ElementStaleError" ? "stale" : "target" };
          }
          throw error;
        }
        await delay(120);
        return await this.observe(action.kind === "type" ? { element: resolved.control.element, text: action.text } : undefined);
      }
      return await this.observe();
    } catch (error) {
      if (error instanceof Error && error.message === "unstable") return { ok: false, code: dispatched ? "unverified" : "stale" };
      if (!dispatched && error instanceof Error && (error.message === "stale" || error.name === "ElementStaleError")) {
        return { ok: false, code: "stale" };
      }
      this.stop();
      if (dispatched) return { ok: false, code: "uncertain" };
      const reason = error instanceof Error ? error.message : "";
      return { ok: false, code: reason === "changed" || reason === "stopped" ? reason : "incomplete" };
    } finally { this.running = false; }
  }
}
