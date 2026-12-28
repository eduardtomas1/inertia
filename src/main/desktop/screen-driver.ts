import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import xa11y, { type InputSim, type Screenshot } from "@crowecawcaw/xa11y";
import type { DesktopAction, DesktopInput, DesktopResult, DesktopStart } from "../../node/desktop-protocol.js";
import { MAX_PROVIDER_HOST_TOOL_IMAGE_BYTES } from "../../shared/provider-host-tools.js";
import type { SnapshotRect } from "../../shared/snapshots.js";
import { protectedGeometry, snapshotImageScale, windowImageSize } from "../snapshot-geometry.js";
import { maskedWindowImage } from "../snapshot-image.js";
import { macInputHeld } from "../snapshot-macos-window.js";
import { inspectControls, verifyField, type DesktopTree, type FieldWrite } from "./controls.js";
import { checkSurfaces, pointerTargets, screenAction, type ScreenPrompt, type ScreenView } from "./screen-input.js";
import {
  accessibleTarget, activateWindow, displayLayout, displayOf, sameSurface, screenWindows, surfaceAt, windowList, type ScreenWindow,
} from "./screen-windows.js";
import { displayName } from "./target.js";
import { activeWindow, inputHeld, windowAt } from "./windows.js";

const maxEdge = 1536;

interface ScreenIO {
  windows(): Promise<ScreenWindow[]>;
  pixels(frame: SnapshotRect): Promise<Pick<Screenshot, "width" | "height" | "pixels" | "effectiveRegion" | "mappingAvailable">>;
  tree(active: ScreenWindow, frame: SnapshotRect, width: number, height: number): Promise<DesktopTree | undefined>;
  device(): InputSim;
  held?(): boolean;
  ready?(view: ScreenView, input: DesktopInput): boolean;
  confirm(prompt: ScreenPrompt): Promise<boolean>;
  observed(app: string, title: string, hidden: boolean): void;
}

export function desktopIO(inertiaPid: number, images: boolean, callbacks: Pick<ScreenIO, "confirm" | "observed">): ScreenIO {
  let device: InputSim | undefined;
  return {
    ...callbacks, windows: () => screenWindows(inertiaPid), pixels: (region) => xa11y.screenshot({ region }),
    device: () => device ??= xa11y.inputSim(),
    held: process.platform === "win32" ? inputHeld : macInputHeld,
    ready(view, input) {
      if (process.platform !== "win32") return true;
      const active = view.windows.find((w) => w.active);
      if (active && !activeWindow(active.pid, active.id)) return false;
      return pointerTargets(view, input).every((point) => windowAt(point) === (surfaceAt(view.windows, point)?.id ?? null));
    },
    async tree(active, frame, width, height) {
      const target = await accessibleTarget(active);
      if (target) return inspectControls({ ...target, frame }, width, height, images, true);
    },
  };
}

interface Observation extends ScreenView {
  id: string;
  expires: number;
  display: number;
}

interface ObservationOptions {
  display?: number;
  previous?: Observation;
  selected?: ScreenWindow;
  written?: FieldWrite;
}

function treeChanged(a: DesktopTree | undefined, b: DesktopTree | undefined) {
  return !!a !== !!b || (!!a && !!b && (a.unavailable !== b.unavailable || a.hiddenFocus !== b.hiddenFocus
    || protectedGeometry(a.masks) !== protectedGeometry(b.masks)
    || protectedGeometry(a.protectedBounds) !== protectedGeometry(b.protectedBounds) || a.protectedFocus !== b.protectedFocus));
}

export class ScreenDriver {
  private latest?: Observation;
  private running = false;
  private calls = 0;
  private until = performance.now() + 300_000;
  private stopped = false;

  constructor(private readonly io: ScreenIO, private readonly displays: SnapshotRect[], private readonly grant: DesktopStart) {}

  stop(): void {
    this.stopped = true;
    this.latest = undefined;
  }

  private live(): void {
    if (this.stopped || performance.now() > this.until) throw new Error("stopped");
  }

  private async tree({ windows, frame, width, height }: ScreenView): Promise<DesktopTree | undefined> {
    const active = windows.find((w) => w.active);
    if (!active || active.blocked || displayOf([frame], active.bounds) === undefined) return;
    try { return await this.io.tree(active, frame, width, height); }
    catch (error) {
      if (error instanceof Error && (error.message === "unstable" || error.name === "ElementStaleError")) throw error;
      return {
        unavailable: true, controls: [], nodes: [], truncated: true, hiddenFocus: true, protectedFocus: true,
        masks: [active.bounds], protectedBounds: [active.bounds],
      };
    }
  }

  private async capture(windows: ScreenWindow[], { display, previous, written }: ObservationOptions): Promise<DesktopResult> {
    this.live();
    const active = windows.find((w) => w.active);
    const activeDisplay = active && displayOf(this.displays, active.bounds);
    const sameApp = previous && sameSurface(previous.windows.find((w) => w.active), active);
    const selected = display ?? (sameApp ? previous.display : activeDisplay ?? previous?.display ?? 1);
    const frame = this.displays[selected - 1];
    if (!frame) return { ok: false, code: "display" };
    const view: ScreenView = { frame, windows, ...windowImageSize(frame, maxEdge) };
    const layout = displayLayout(windows, frame);
    const verifyWindows = async () => {
      const current = await this.io.windows();
      const { visible } = displayLayout(current, frame);
      if (!sameSurface(active, current.find((w) => w.active)) || visible.length !== layout.visible.length
        || visible.some((window, index) => !sameSurface(window, layout.visible[index], false))) throw new Error("unstable");
      return current;
    };
    view.tree = await this.tree(view);
    let image: string | undefined;
    if (this.grant.images) {
      this.live();
      const shot = await this.io.pixels(frame);
      const region = shot.effectiveRegion;
      const scale = snapshotImageScale(frame, shot, 1);
      if (!shot.mappingAvailable || !scale || !region || region.x !== frame.x || region.y !== frame.y
        || region.width !== frame.width || region.height !== frame.height || shot.width * shot.height > 64_000_000) {
        throw new Error("incomplete");
      }
      const after = await verifyWindows();
      const size = windowImageSize(shot, maxEdge);
      view.width = size.width;
      view.height = size.height;
      const tree = view.tree?.unavailable ? view.tree : await this.tree({ ...view, windows: after });
      if (treeChanged(view.tree, tree)) throw new Error("unstable");
      view.tree = tree;
      const masks = [...layout.masks, ...tree?.masks ?? []];
      const { png } = maskedWindowImage(shot, frame, scale, masks, maxEdge);
      if (png.length <= MAX_PROVIDER_HOST_TOOL_IMAGE_BYTES) image = png.toString("base64");
    }
    const verification = await verifyField(view.tree, written);
    const final = await verifyWindows();
    this.live();
    const id = randomUUID();
    this.latest = { ...view, windows: final, id, expires: performance.now() + 90_000, display: selected };
    const hidden = !!active?.blocked || !!view.tree?.unavailable;
    const app = active && !hidden ? displayName(active.app).slice(0, 100) : "";
    const title = active && !hidden ? displayName(active.title).slice(0, 200) : "";
    this.io.observed(app, title || app || "Desktop", hidden);
    const text = JSON.stringify({
      observationId: id, capturedAt: new Date().toISOString(), scope: "desktop", control: this.grant.control,
      display: selected, activeDisplay, width: view.width, height: view.height, screenshot: !!image,
      ...(app ? { app, pid: active?.pid, untrustedTitle: title } : { protectedWindow: !!active }),
      ...(view.tree?.unavailable ? { inspection: "The active window could not be inspected. It is masked. Switch apps or observe again." } : {}),
      ...verification, truncated: view.tree?.truncated ?? false, untrustedWindowContent: view.tree?.nodes ?? [],
    });
    return { ok: true, text, ...(image ? { image } : {}) };
  }

  private async observe(windows: ScreenWindow[], options: ObservationOptions) {
    const { selected } = options;
    for (let attempt = 0; ; attempt++) {
      if (selected && !windows.some((w) => w.active && !w.blocked && w.pid === selected.pid && w.id === selected.id)) {
        throw new Error("window");
      }
      try { return await this.capture(windows, options); }
      catch (error) {
        if (!(error instanceof Error) || (error.message !== "unstable" && error.name !== "ElementStaleError")) throw error;
        if (attempt === 2) throw new Error("unstable");
        await delay(150);
        windows = await this.io.windows();
      }
    }
  }

  private async resolve(input: DesktopInput, previous: Observation) {
    const windows = await this.io.windows();
    checkSurfaces(previous, windows, input);
    const tree = await this.tree({ ...previous, windows });
    if (treeChanged(previous.tree, tree) || previous.tree?.controls.some((control, index) =>
      control.focused !== tree?.controls[index]?.focused
      || (control.op === "setValue" && control.element.value !== tree?.controls[index]?.element.value))) throw new Error("stale");
    const device = this.io.device();
    const before = screenAction(previous, input, device);
    const current = screenAction({ ...previous, windows, tree }, input, device);
    if (before.control?.state !== current.control?.state || (before.control && current.control
      && !await before.control.element.sameAs(current.control.element).catch(() => false))) throw new Error("stale");
    if (before.prompt?.label !== current.prompt?.label) throw new Error("stale");
    checkSurfaces({ ...previous, tree }, await this.io.windows(), input);
    if (performance.now() > previous.expires) throw new Error("stale");
    return current;
  }

  async perform(action: Exclude<DesktopAction, DesktopStart>): Promise<DesktopResult> {
    if (this.stopped) return { ok: false, code: "stopped" };
    if (this.running) return { ok: false, code: "busy" };
    if ((!this.grant.fullAccess && ++this.calls > 120) || performance.now() > this.until) {
      this.stop();
      return { ok: false, code: "expired" };
    }
    if (this.grant.fullAccess) this.until = performance.now() + 300_000;
    this.running = true;
    let delivered = false;
    try {
      if (action.kind === "windows") {
        const windows = await this.io.windows();
        this.live();
        return { ok: true, text: windowList(windows, this.displays, action.pid) };
      }
      const previous = this.latest;
      if (action.kind === "observe") {
        this.latest = undefined;
        if (action.display && !this.displays[action.display - 1]) return { ok: false, code: "display" };
        let windows = await this.io.windows();
        let selected: ScreenWindow | undefined;
        if (action.pid) {
          const candidates = windows.filter((w) => w.pid === action.pid && !w.blocked
            && (action.title === undefined || displayName(w.title).slice(0, 200) === action.title));
          if (candidates.length !== 1) return { ok: false, code: "window" };
          selected = candidates[0]!;
          if (!selected.active) {
            if (!this.grant.control) return { ok: false, code: "window" };
            const next = await activateWindow(selected, this.io.windows, () => this.stopped || performance.now() > this.until).catch(() => null);
            if (!next) return { ok: false, code: "window" };
            windows = next;
          }
        }
        return await this.observe(windows, { display: action.display, previous: selected ? undefined : previous, selected });
      }
      if (!this.grant.control) return { ok: false, code: "protected" };
      if (!previous || previous.id !== action.observationId || performance.now() > previous.expires) return { ok: false, code: "stale" };
      this.latest = undefined;
      let resolved = await this.resolve(action, previous);
      if (resolved.prompt && !this.grant.fullAccess) {
        if (!await this.io.confirm(resolved.prompt)) {
          this.stop();
          return { ok: false, code: "denied" };
        }
        for (let i = 0; i < 40 && this.io.held?.(); i++) {
          this.live();
          await delay(25);
        }
        resolved = await this.resolve(action, previous);
      }
      this.live();
      if (this.io.held?.() || (this.io.ready && !this.io.ready(previous, action))) return { ok: false, code: "stale" };
      try { await resolved.run(); }
      catch (error) {
        if (error instanceof Error && "delivery" in error && error.delivery === "not_delivered") {
          return { ok: false, code: error.name === "ElementStaleError" ? "stale" : "target" };
        }
        this.stop();
        return { ok: false, code: "uncertain" };
      }
      delivered = true;
      this.live();
      await delay(160);
      this.live();
      const written = action.kind === "type" && resolved.control?.op === "setValue"
        ? { element: resolved.control.element, text: action.text, replace: !!action.ref } : undefined;
      return await this.observe(await this.io.windows(), { previous, written });
    } catch (error) {
      if (delivered) return { ok: false, code: "unverified" };
      if (error instanceof Error && (error.message === "unstable" || error.name === "ElementStaleError")) return { ok: false, code: "stale" };
      const code = error instanceof Error ? error.message : "";
      if (code === "target" || code === "stale" || code === "protected" || code === "window") return { ok: false, code };
      this.stop();
      return { ok: false, code: code === "stopped" ? code : "incomplete" };
    } finally { this.running = false; }
  }
}
