import { createCanvas, ImageData, loadImage, type Image } from "@napi-rs/canvas";
import type { ProviderId } from "../shared/provider.js";
import { MAX_PROVIDER_HOST_TOOL_IMAGE_BYTES } from "../shared/provider-host-tools.js";
import type { SnapshotRect } from "../shared/snapshots.js";
import { snapshotMaskRect, windowImageSize } from "./snapshot-geometry.js";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export async function windowImage(png: Buffer): Promise<Image> {
  if (png.length < 24 || !png.subarray(0, 8).equals(PNG_SIGNATURE) || png.toString("latin1", 12, 16) !== "IHDR"
    || png.readUInt32BE(16) * png.readUInt32BE(20) > 32_000_000) throw new Error("Invalid window image.");
  return await loadImage(png);
}

export function maskedWindowImage(
  shot: Image | { width: number; height: number; pixels: Uint8Array },
  bounds: SnapshotRect,
  imageScale: { x: number; y: number },
  redactions: readonly SnapshotRect[],
  maxEdge: number,
) {
  const canvas = createCanvas(shot.width, shot.height);
  const ctx = canvas.getContext("2d");
  if ("pixels" in shot) {
    const { buffer, byteOffset, byteLength } = shot.pixels;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(buffer, byteOffset, byteLength), shot.width, shot.height), 0, 0);
  } else ctx.drawImage(shot, 0, 0);
  ctx.fillStyle = "#242424";
  for (const rect of redactions) {
    const mask = snapshotMaskRect(rect, bounds, imageScale);
    ctx.fillRect(mask.x, mask.y, mask.width, mask.height);
  }
  const { scale, width, height } = windowImageSize(shot, maxEdge);
  const output = scale === 1 ? canvas : createCanvas(width, height);
  if (output !== canvas) {
    const scaled = output.getContext("2d");
    scaled.drawImage(canvas, 0, 0, width, height);
    scaled.fillStyle = "#242424";
    for (const rect of redactions) {
      const mask = snapshotMaskRect(rect, bounds, { x: width / bounds.width, y: height / bounds.height });
      scaled.fillRect(mask.x, mask.y, mask.width, mask.height);
    }
  }
  return { canvas: output, scale, width: output.width, height: output.height };
}

export function encodeDesktopImage({ canvas }: ReturnType<typeof maskedWindowImage>, provider: ProviderId): string | undefined {
  const limit = provider === "claude" || provider === "codex" || provider === "pi" ? MAX_PROVIDER_HOST_TOOL_IMAGE_BYTES : 640 * 1024;
  const png = canvas.toBuffer("image/png");
  if (png.length <= limit) return png.toString("base64");
  for (const quality of [82, 50, 28]) {
    const jpeg = canvas.toBuffer("image/jpeg", quality);
    if (jpeg.length <= limit) return jpeg.toString("base64");
  }
  return undefined;
}
