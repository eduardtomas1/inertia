import type { SnapshotRect } from "../shared/snapshots.js";

interface SnapshotImageScale { x: number; y: number }

export function protectedGeometry(rectangles: readonly SnapshotRect[]): string {
  return JSON.stringify(rectangles.map(({ x, y, width, height }) => JSON.stringify([x, y, width, height])).sort());
}

export function windowImageSize(shot: { width: number; height: number }, maxEdge: number) {
  const scale = Math.min(1, maxEdge / shot.width, maxEdge / shot.height);
  return { scale, width: Math.max(1, Math.round(shot.width * scale)), height: Math.max(1, Math.round(shot.height * scale)) };
}

export function snapshotImageScale(
  frame: SnapshotRect, image: { width: number; height: number }, pixelTolerance = Infinity,
): SnapshotImageScale | null {
  const x = image.width / frame.width;
  const y = image.height / frame.height;
  if (![x, y].every((value) => Number.isFinite(value) && value > 0)) return null;
  const fits = (scale: number): boolean => Math.abs(frame.width * scale - image.width) <= pixelTolerance
    && Math.abs(frame.height * scale - image.height) <= pixelTolerance;
  return fits(x) || fits(y) ? { x, y } : null;
}

export function snapshotMaskRect(rect: SnapshotRect, frame: SnapshotRect, scale: SnapshotImageScale): SnapshotRect {
  const left = Math.floor((rect.x - frame.x) * scale.x) - 2;
  const top = Math.floor((rect.y - frame.y) * scale.y) - 2;
  const right = Math.ceil((rect.x + rect.width - frame.x) * scale.x) + 2;
  const bottom = Math.ceil((rect.y + rect.height - frame.y) * scale.y) + 2;
  return { x: left, y: top, width: right - left, height: bottom - top };
}
