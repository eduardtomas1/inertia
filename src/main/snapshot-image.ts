import { createCanvas, ImageData, loadImage, type Image } from "@napi-rs/canvas";
import type { SnapshotRect } from "../shared/snapshots.js";
import { snapshotMaskRect } from "./snapshot-geometry.js";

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
  const scale = Math.min(1, maxEdge / shot.width, maxEdge / shot.height);
  const output = scale === 1 ? canvas : createCanvas(Math.max(1, Math.round(shot.width * scale)), Math.max(1, Math.round(shot.height * scale)));
  if (output !== canvas) output.getContext("2d").drawImage(canvas, 0, 0, output.width, output.height);
  return { png: output.toBuffer("image/png"), scale, width: output.width, height: output.height };
}
